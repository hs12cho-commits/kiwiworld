const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const mongoose = require('mongoose');
require('dotenv').config();
const path = require('path');

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
    cors: {
        origin: "*", // Github Pages 등 외부 도메인에서 접속 허용
        methods: ["GET", "POST"]
    }
});

app.use(express.static('public'));

// --- MongoDB 연결 및 스키마 세팅 ---
const MONGODB_URI = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/kiwiworld';

mongoose.connect(MONGODB_URI)
    .then(() => console.log('✅ MongoDB 연결 성공!'))
    .catch(err => console.error('❌ MongoDB 연결 실패:', err));

// 유저 스키마
const userSchema = new mongoose.Schema({
    name: { type: String, unique: true },
    kc: { type: Number, default: 100 },
    inventory: { type: Object, default: {} },
    jailTime: { type: Number, default: 0 },
    friends: { type: Array, default: [] },
    followers: { type: Number, default: 0 }
});
const User = mongoose.model('User', userSchema);

// 월드(농장) 스키마
const worldSchema = new mongoose.Schema({
    key: { type: String, unique: true }, // "tx,ty"
    type: String,
    owner: String,
    ownerId: String,
    plantedAt: Number,
    duration: Number
});
const World = mongoose.model('World', worldSchema);

let userDB = {}; // 인메모리 캐시 역할
let farmTiles = {};

// 초기 데이터 로드 (MongoDB -> 인메모리)
async function loadDatabase() {
    try {
        const users = await User.find({});
        users.forEach(u => {
            userDB[u.name] = {
                kc: u.kc, inventory: u.inventory,
                jailTime: u.jailTime, friends: u.friends, followers: u.followers
            };
        });

        const tiles = await World.find({});
        tiles.forEach(t => {
            farmTiles[t.key] = {
                type: t.type, owner: t.owner, ownerId: t.ownerId,
                plantedAt: t.plantedAt, duration: t.duration
            };
        });
        console.log(`로딩 완료: 유저 ${users.length}명, 농장 타일 ${tiles.length}개`);
    } catch (e) {
        console.error("MongoDB 데이터 로드 에러:", e);
    }
}
loadDatabase();

const players = {};
let adminId = null;
const bannedNames = new Set();
let isEmpActive = false;

// --- AI 봇 시스템 ---
const bots = [
    { id: 'bot_farmer', name: '땀흘리는푸딩', character: '푸딩', x: 200, y: 200, scene: 'plaza', type: 'farmer', kc: 0, hp: 100, maxHp: 100, isWanted: false, combo: 0 },
    { id: 'bot_troll', name: '분노의대파', character: '대파', x: 0, y: -200, scene: 'plaza', type: 'troll', kc: 0, hp: 100, maxHp: 100, isWanted: false, combo: 0, jailTime: 0 },
    { id: 'bot_talker', name: '김고질라짱', character: '김고질라', x: 0, y: 50, scene: 'plaza', type: 'talker', kc: 0, hp: 100, maxHp: 100, isWanted: false, combo: 0 },
    { id: 'bot_fighter', name: '저주받은키위', character: '키위', x: 0, y: 0, scene: 'arena', type: 'fighter', kc: 0, hp: 500, maxHp: 500, isWanted: false, combo: 0 },
    { id: 'bot_tourist', name: '알파카 관광객', character: '알파카', x: 100, y: 0, scene: 'plaza', type: 'tourist', kc: 0, hp: 100, maxHp: 100, isWanted: false, combo: 0 },
    { id: 'bot_cleaner', name: '푸딩 청소부', character: '푸딩', x: -100, y: 100, scene: 'plaza', type: 'cleaner', kc: 0, hp: 100, maxHp: 100, isWanted: false, combo: 0 },
    { id: 'bot_farm_manager', name: '농장관리인 김고질라', character: '김고질라', x: 150, y: 150, scene: 'plaza', type: 'manager', kc: 0, hp: 100, maxHp: 100, isWanted: false, combo: 0 }
];

function processDeath(target, attacker) {
    if (target.hp <= 0) {
        // 부활 (임시 위치)
        setTimeout(() => {
            target.hp = target.maxHp;
            target.x = 0; target.y = 0; target.combo = 0;
            io.emit('stateUpdate', players);
        }, 3000);
    }
}

function initBots() {
    bots.forEach(b => {
        players[b.id] = b;
    });
}
initBots();

// 봇 행동 루프 (초당 2회)
setInterval(() => {
    bots.forEach(b => {
        let p = players[b.id];
        if (!p || p.hp <= 0) return;

        // 1. 트롤링 봇 (감옥 처리)
        if (p.type === 'troll' && Date.now() < p.jailTime) {
            if (Math.random() < 0.05) {
                io.emit('chatMessage', { name: p.name, message: "아 억울하다고!! 내가 안털었어!!" });
            }
            return;
        }

        // 이동 로직 (간단한 랜덤 워크 및 타겟 추적)
        if (p.type === 'farmer') {
            // 농장 구역(100~500, 100~500) 배회
            p.x += (Math.random() - 0.5) * 10;
            p.y += (Math.random() - 0.5) * 10;
            p.x = Math.max(100, Math.min(500, p.x));
            p.y = Math.max(100, Math.min(500, p.y));

            // 씨앗 심기 확률
            if (Math.random() < 0.02) {
                let tx = Math.floor(p.x / 60) * 60;
                let ty = Math.floor(p.y / 60) * 60;
                let key = `${tx},${ty}`;
                if (!farmTiles[key]) {
                    farmTiles[key] = { type: '밀 씨앗', owner: p.name, ownerId: p.id, plantedAt: Date.now(), duration: 60000 };
                    io.emit('farmUpdate', farmTiles);
                } else {
                    // 수확 시도
                    let tile = farmTiles[key];
                    if (Date.now() - tile.plantedAt >= tile.duration) {
                        delete farmTiles[key];
                        io.emit('farmUpdate', farmTiles);
                    }
                }
            }
        }
        else if (p.type === 'troll') {
            if (!p.isWanted) {
                // 상점으로 접근
                p.x += (0 - p.x) * 0.05 + (Math.random() - 0.5) * 10;
                p.y += (-300 - p.y) * 0.05 + (Math.random() - 0.5) * 10;

                // 가끔 상점 털기
                if (Math.hypot(p.x - 0, p.y - (-300)) < 100 && Math.random() < 0.01) {
                    p.isWanted = true;
                    io.emit('chatMessage', { name: 'SYSTEM', message: `🚨 [속보] ${p.name}님이 쿼카 상점을 털었습니다! (경찰 추격 시작)` });
                    // 10초 뒤 체포
                    setTimeout(() => {
                        if (players[p.id] && players[p.id].isWanted) {
                            players[p.id].isWanted = false;
                            players[p.id].jailTime = Date.now() + 30000;
                            players[p.id].x = 2000; players[p.id].y = 2000;
                            io.emit('chatMessage', { name: 'SYSTEM', message: `조세호 순경: "${p.name}, 당신을 특수절도미수죄로 30초 구속합니다."` });
                        }
                    }, 10000);
                }
            } else {
                // 도망치기 (광장 뱅뱅 돌기)
                p.x += (Math.random() - 0.5) * 30;
                p.y += (Math.random() - 0.5) * 30;
            }
        }
        else if (p.type === 'talker') {
            // 대파 동상 근처 배회
            p.x += (0 - p.x) * 0.02 + (Math.random() - 0.5) * 5;
            p.y += (0 - p.y) * 0.02 + (Math.random() - 0.5) * 5;

            if (Math.random() < 0.01) {
                const lines = ["아 오늘 파전 땡기네", "야 지하 격투장 갈 사람?", "쿼카 사장 수상하지 않냐", "카지노 화장실에서 이상한 소리 나던데"];
                io.emit('chatMessage', { name: p.name, message: lines[Math.floor(Math.random() * lines.length)] });
            }
        }
        else if (p.type === 'fighter') {
            // 지하 격투장 배회 및 유저 공격
            let target = null;
            let minDist = 300;

            for (let id in players) {
                if (id !== p.id && !bots.some(b => b.id === id) && players[id].hp > 0 && players[id].scene === 'arena') {
                    let dist = Math.hypot(players[id].x - p.x, players[id].y - p.y);
                    if (dist < minDist) {
                        minDist = dist;
                        target = players[id];
                    }
                }
            }

            if (target) {
                // 추격
                p.x += (target.x - p.x) * 0.1;
                p.y += (target.y - p.y) * 0.1;

                if (minDist < 60 && Math.random() < 0.2) {
                    // 평타
                    target.hp -= 5;
                    p.combo++;
                    processDeath(target, p);
                }

                // 가끔 스킬 사용
                if (Math.random() < 0.05) {
                    let skill = Math.random() < 0.5 ? 'Q' : 'R'; // 스쿠나 해, 팔 컨셉
                    io.emit('skillEffect', {
                        char: p.character, skill: skill,
                        startX: p.x, startY: p.y, targetX: target.x, targetY: target.y, attackerId: p.id
                    });

                    // 직선 로직
                    let dx = target.x - p.x; let dy = target.y - p.y;
                    let dist = Math.hypot(dx, dy) || 1;
                    let ux = dx / dist; let uy = dy / dist;

                    let tx = target.x - p.x; let ty = target.y - p.y;
                    let dot = tx * ux + ty * uy;
                    let perp = Math.abs(tx * uy - ty * ux);

                    if (dot > 0 && perp < 60) {
                        target.hp -= 15;
                        processDeath(target, p);
                    }
                }
            } else {
                p.x += (0 - p.x) * 0.05 + (Math.random() - 0.5) * 10;
                p.y += (0 - p.y) * 0.05 + (Math.random() - 0.5) * 10;
            }
        }
        else if (p.type === 'tourist') {
            // 대파 동상 주변 순회
            let targetX = 100 * Math.cos(Date.now() / 2000);
            let targetY = 100 * Math.sin(Date.now() / 2000);
            p.x += (targetX - p.x) * 0.05;
            p.y += (targetY - p.y) * 0.05;

            if (Math.random() < 0.01) {
                io.emit('chatMessage', { name: p.name, message: "이 대파 동상... 쫀득해서 맛있어 보이네. 📸찰칵" });
            }
        }
        else if (p.type === 'cleaner') {
            // 통통 튀며 무작위 배회 (속도 빠름, 크게 움직임)
            p.x += (Math.random() - 0.5) * 50;
            p.y += (Math.random() - 0.5) * 50;

            if (p.x < -300) p.x = -300; if (p.x > 300) p.x = 300;
            if (p.y < -300) p.y = -300; if (p.y > 300) p.y = 300;

            if (Math.random() < 0.02) {
                io.emit('chatMessage', { name: p.name, message: "비켜! 푸딩 푸딩! 🧹쓰윽쓰윽" });
            }
        }
        else if (p.type === 'manager') {
            // 농장(100~500, 100~500) 주변 순회
            let targetX = p.x + (Math.random() - 0.5) * 60;
            let targetY = p.y + (Math.random() - 0.5) * 60;

            if (targetX < 100) targetX = 100; if (targetX > 500) targetX = 500;
            if (targetY < 100) targetY = 100; if (targetY > 500) targetY = 500;

            p.x += (targetX - p.x) * 0.1;
            p.y += (targetY - p.y) * 0.1;

            if (Math.random() < 0.01 && Object.keys(farmTiles).length > 0) {
                io.emit('chatMessage', { name: p.name, message: "흠... 작물이 아주 말랑말랑하게 잘 크고 있군. (끄덕끄덕)" });
            }
        }
    });
    io.emit('stateUpdate', players);
}, 500);

const itemPrices = {
    "밀 씨앗": 30,
    "마력 토마토 씨앗": 200,
    "식인 식물 씨앗": 3000,
    "낡은 열쇠": 10000,
    "티타늄 모터 괭이": 1000,
    "알루미늄 빠따": 2000,
    "EMP 수류탄": 5000
};

io.on('connection', (socket) => {
    // 1. 게임 접속
    socket.on('joinGame', (data) => {
        if (bannedNames.has(data.name)) {
            socket.emit('banned');
            return;
        }

        if (!userDB[data.name]) {
            userDB[data.name] = { kc: 100, inventory: {}, jailTime: 0, friends: [], followers: 0 };
        }
        let u = userDB[data.name];

        players[socket.id] = {
            id: socket.id,
            name: data.name,
            character: data.character,
            x: 0, y: 0,
            scene: 'plaza', // 현재 맵 (plaza, casino, arena)
            kc: u.kc,
            followers: u.followers || 0,
            friends: u.friends || [],
            inventory: u.inventory,
            isAdmin: false,
            isWanted: false,
            jailTime: u.jailTime,
            hp: 100,
            maxHp: 100,
            combo: 0
        };

        // 감옥 확인
        if (Date.now() < u.jailTime) {
            players[socket.id].x = 2000;
            players[socket.id].y = 2000;
            socket.emit('chatMessage', { name: 'SYSTEM', message: `⛓️ 진행 중인 감옥 형기가 남아있어 감옥에서 시작합니다.` });
        }

        console.log(`[입장] ${data.name} (${data.character})`);
        socket.emit('joinSuccess', players[socket.id]);
        socket.emit('farmUpdate', farmTiles);
        io.emit('stateUpdate', players);
    });

    // 2. 캐릭터 이동
    socket.on('move', (data) => {
        if (players[socket.id]) {
            players[socket.id].x = data.x;
            players[socket.id].y = data.y;
            io.emit('stateUpdate', players);
        }
    });

    // 3. 채팅 기능
    socket.on('chatMessage', (msg) => {
        if (players[socket.id]) {
            io.emit('chatMessage', {
                name: players[socket.id].name,
                message: msg
            });
        }
    });

    // -- 5. 관리자 기능 --
    socket.on('adminLogin', (password) => {
        if (password === '121212') {
            if (adminId === null || !players[adminId]) {
                adminId = socket.id;
                if (players[socket.id]) players[socket.id].isAdmin = true;
                socket.emit('adminSuccess');
                io.emit('chatMessage', { name: 'SYSTEM', message: `👑 누군가 관리자 권한을 획득했습니다!` });
                io.emit('stateUpdate', players);
            } else {
                socket.emit('chatMessage', { name: 'SYSTEM', message: `❌ 이미 관리자가 존재합니다.` });
            }
        }
    });

    socket.on('adminAction', (data) => {
        if (socket.id !== adminId) return; // 찐 관리자만
        if (data.action === 'ban' && data.targetName) {
            bannedNames.add(data.targetName);
            for (let id in players) {
                if (players[id].name === data.targetName) {
                    io.to(id).emit('banned');
                    delete players[id];
                }
            }
            io.emit('chatMessage', { name: 'SYSTEM', message: `🚨 ${data.targetName}님이 추방 및 차단되었습니다.` });
            io.emit('stateUpdate', players);
        } else if (data.action === 'unban' && data.targetName) {
            bannedNames.delete(data.targetName);
            socket.emit('chatMessage', { name: 'SYSTEM', message: `✅ ${data.targetName}님 차단 해제됨.` });
        } else if (data.action === 'money' && data.targetName) {
            for (let id in players) {
                if (players[id].name === data.targetName) {
                    players[id].kc += 9999999;
                    io.to(id).emit('chatMessage', { name: 'SYSTEM', message: `💰 관리자로부터 무한 KC를 받았습니다!` });
                }
            }
            io.emit('stateUpdate', players);
        } else if (data.action === 'grantAdmin' && data.targetName) {
            for (let id in players) {
                if (players[id].name === data.targetName) {
                    players[id].isAdmin = true;
                    adminId = id; // 1명 한정이므로 권한 이양
                    io.to(id).emit('adminSuccess');
                    io.to(id).emit('chatMessage', { name: 'SYSTEM', message: `👑 관리자 권한을 인계받았습니다.` });
                }
            }
            io.emit('stateUpdate', players);
        }
    });

    // -- 6. 소셜 기능 (친구/팔로우) --
    socket.on('addFriend', (targetId) => {
        if (players[socket.id] && players[targetId] && socket.id !== targetId) {
            let p1 = players[socket.id];
            let p2 = players[targetId];
            if (!p1.friends.includes(p2.name)) {
                p1.friends.push(p2.name);
                p2.followers += 1;

                // 영구 DB 연동 반영
                if (userDB[p1.name]) userDB[p1.name].friends = p1.friends;
                if (userDB[p2.name]) userDB[p2.name].followers = p2.followers;

                io.to(socket.id).emit('chatMessage', { name: 'SYSTEM', message: `🤝 ${p2.name}님을 친구로 추가했습니다.` });
                io.to(targetId).emit('chatMessage', { name: 'SYSTEM', message: `💘 ${p1.name}님이 나를 팔로우(친추)했습니다!` });
                io.emit('stateUpdate', players);
            }
        }
    });

    // -- 7. 상점 및 농장 (경제) --
    socket.on('buyItem', (itemName) => {
        let p = players[socket.id];
        let price = itemPrices[itemName];
        if (p && price !== undefined && p.kc >= price) {
            p.kc -= price;
            p.inventory[itemName] = (p.inventory[itemName] || 0) + 1;
            socket.emit('chatMessage', { name: 'SYSTEM', message: `🛒 [${itemName}] 구매 완료!` });
            io.emit('stateUpdate', players);
        } else {
            socket.emit('chatMessage', { name: 'SYSTEM', message: `❌ 돈(KC)이 부족합니다.` });
        }
    });

    socket.on('plantSeed', (data) => {
        let p = players[socket.id];
        if (!p || !p.inventory[data.seed] || p.inventory[data.seed] <= 0) return; // 씨앗 읎음

        let tx = Math.floor(data.x / 60) * 60;
        let ty = Math.floor(data.y / 60) * 60;
        let key = `${tx},${ty}`;

        if (!farmTiles[key]) {
            p.inventory[data.seed]--;
            farmTiles[key] = {
                type: data.seed,
                owner: p.name,
                ownerId: socket.id,
                plantedAt: Date.now(),
                duration: data.seed.includes('밀') ? 60000 : (data.seed.includes('토마토') ? 300000 : 900000)
            };
            io.emit('farmUpdate', farmTiles);
            io.emit('stateUpdate', players);
        }
    });

    socket.on('harvest', (data) => {
        let tx = Math.floor(data.x / 60) * 60;
        let ty = Math.floor(data.y / 60) * 60;
        let key = `${tx},${ty}`;
        let tile = farmTiles[key];
        let p = players[socket.id];

        if (tile && p) {
            let elapsed = Date.now() - tile.plantedAt;
            if (elapsed >= tile.duration) {
                let reward = tile.type.includes('밀') ? 100 : (tile.type.includes('토마토') ? 1000 : 10000);
                p.kc += reward;
                delete farmTiles[key];
                socket.emit('chatMessage', { name: 'SYSTEM', message: `🌾 수확 성공! +${reward} KC` });
                io.emit('farmUpdate', farmTiles);
                io.emit('stateUpdate', players);
            } else {
                let left = Math.ceil((tile.duration - elapsed) / 1000);
                socket.emit('chatMessage', { name: 'SYSTEM', message: `⏳ 아직 안 자랐습니다! (${left}초 남음)` });
            }
        }
    });

    // -- 5. 카지노 시스템 --
    socket.on('spinSlot', () => {
        let p = players[socket.id];
        if (isEmpActive) {
            socket.emit('chatMessage', { name: 'SYSTEM', message: `🔌 카지노 슬롯머신이 EMP로 인해 고장났습니다!` });
            return;
        }
        if (p && p.kc >= 10) {
            p.kc -= 10;
            let n1 = Math.floor(Math.random() * 7);
            let n2 = Math.floor(Math.random() * 7);
            let n3 = Math.floor(Math.random() * 7);

            // 7번 인덱스는 '💩' 로 가정. 
            // 똥 3개 나오면 3초 스턴 (이동 패널티 부여)
            let result = 0;
            if (n1 === 6 && n2 === 6 && n3 === 6) { // 똥잭팟
                io.to(socket.id).emit('chatMessage', { name: 'SYSTEM', message: '💩 똥 잭팟 달성! 3초간 기절합니다.' });
                io.to(socket.id).emit('stunEvent', 3000); // 클라에 스턴 이벤트 보냄
            } else if (n1 === n2 && n2 === n3) {
                result = 500;
                p.kc += result;
                io.emit('chatMessage', { name: 'SYSTEM', message: `🎰 [잭팟] ${p.name}님이 500 KC 당첨!` });
            } else if (n1 === n2 || n2 === n3 || n1 === n3) {
                result = 20;
                p.kc += result;
            }

            io.to(socket.id).emit('slotResult', { n1, n2, n3, win: result });
            io.emit('stateUpdate', players);
        } else {
            io.to(socket.id).emit('chatMessage', { name: 'SYSTEM', message: '돈이 부족합니다.' });
        }
    });

    socket.on('useItem', (itemName) => {
        let p = players[socket.id];
        if (p && p.inventory[itemName] > 0) {
            p.inventory[itemName]--;
            if (itemName === 'EMP 수류탄') {
                isEmpActive = true;
                io.emit('empEvent', true);
                io.emit('chatMessage', { name: 'SYSTEM', message: `💥 콰쾅! 누군가 EMP를 터뜨렸습니다!! 카지노 일시 마비!!` });
                setTimeout(() => {
                    isEmpActive = false;
                    io.emit('empEvent', false);
                }, 5000);
            }
            io.emit('stateUpdate', players);
        }
    });

    socket.on('robShop', () => {
        let p = players[socket.id];
        if (p && !p.isWanted) {
            p.isWanted = true;
            p.kc += 5000;
            io.emit('chatMessage', { name: 'SYSTEM', message: `🚨 [속보] ${p.name}님이 쿼카 상점을 털었습니다! (경찰 추격 시작)` });
            io.emit('stateUpdate', players);

            setTimeout(() => {
                if (players[socket.id] && players[socket.id].isWanted) {
                    players[socket.id].isWanted = false;
                    io.emit('chatMessage', { name: 'SYSTEM', message: `🚓 경찰이 ${p.name}님 추격을 포기했습니다.` });
                    io.emit('stateUpdate', players);
                }
            }, 60000); // 1분 추격
        }
    });

    socket.on('arrested', () => {
        let p = players[socket.id];
        if (p && p.isWanted) {
            p.isWanted = false;
            p.jailTime = Date.now() + 30000;
            p.kc = Math.max(0, p.kc - 5000); // 돈 몰수
            p.x = 2000; p.y = 2000;
            if (userDB[p.name]) userDB[p.name].jailTime = p.jailTime;
            io.to(socket.id).emit('chatMessage', { name: 'SYSTEM', message: `조세호 순경: "당신을 쿼카 특수절도죄로 30초 구속합니다."` });
            io.emit('stateUpdate', players);
        }
    });

    // -- 7. 카지노 동물 레이싱 시스템 --
    let isRacing = false;
    let racers = [];

    // 매 60초마다 레이싱 시작
    setInterval(() => {
        if (isRacing) return;
        isRacing = true;
        racers = [
            { id: 0, name: '알파카', progress: 0, emojis: '🦙' },
            { id: 1, name: '푸딩', progress: 0, emojis: '🍮' },
            { id: 2, name: '쿼카', progress: 0, emojis: '🐹' },
            { id: 3, name: '키위', progress: 0, emojis: '🥝' }
        ];
        io.emit('chatMessage', { name: 'SYSTEM (카지노 방장)', message: '📢 곧 동물 레이싱이 시작됩니다! 100을 먼저 달성하는 동물이 승리합니다.' });

        let raceInterval = setInterval(() => {
            let winId = -1;
            racers.forEach(r => {
                // 난수 기반 전진
                r.progress += Math.random() * 5;
                if (r.progress >= 100 && winId === -1) winId = r.id;
            });

            io.emit('raceUpdate', racers);

            if (winId !== -1) {
                clearInterval(raceInterval);
                io.emit('chatMessage', { name: 'SYSTEM', message: `🏆 [레이스 종료] ${racers[winId].name} 우승 !!` });
                setTimeout(() => { isRacing = false; }, 10000); // 10초 뒤 초기화 대기
            }
        }, 500);
    }, 60000);

    // -- 9. 공통 전투 및 격투장 시스템 --
    const comboTimers = {};

    function processDeath(target, attacker) {
        if (target.hp <= 0) {
            io.emit('chatMessage', { name: 'SYSTEM', message: `💀 ${target.name}님이 ${attacker.name}님에게 당했습니다.` });
            target.x = 0; target.y = 0; // 광장 부활
            target.hp = target.maxHp;
            attacker.combo = 0;
            if (target.isWanted) target.isWanted = false; // 경찰 어그로도 풀림
        }
    }

    socket.on('attackPlayer', (data) => {
        let attacker = players[socket.id];
        let target = players[data.targetId];
        if (attacker && target && target.hp > 0) {
            if (target.isAdmin) return; // 관리자 무적

            target.hp = Math.max(0, target.hp - 10);
            attacker.combo++;

            clearTimeout(comboTimers[socket.id]);
            comboTimers[socket.id] = setTimeout(() => {
                if (players[socket.id]) players[socket.id].combo = 0;
            }, 2000); // 2초간 안 때리면 초기화

            if (attacker.combo >= 5 && attacker.combo % 5 === 0) {
                let sponsor = attacker.combo * 10;
                attacker.kc += sponsor;
                io.emit('chatMessage', { name: 'SYSTEM (AI 관객)', message: `🔥 우와아앙!! ${attacker.name}의 ${attacker.combo} 콤보!! (+${sponsor} KC 후원)` });
            }

            processDeath(target, attacker);
            io.emit('stateUpdate', players);
        }
    });

    socket.on('useSkill', (data) => {
        let p = players[socket.id];
        if (!p) return;

        // 영역 전개 (G키)
        if (data.skill === 'G') {
            io.emit('domainExpansion', { owner: p.name, char: p.character, x: p.x, y: p.y });
            return;
        }

        // 스킬 이펙트 브로드캐스트
        io.emit('skillEffect', {
            char: p.character, skill: data.skill,
            startX: p.x, startY: p.y, targetX: data.x, targetY: data.y, attackerId: socket.id
        });

        // 간이 타격 판정 (직진 관통, 광역 등)
        let dx = data.x - p.x; let dy = data.y - p.y;
        let dist = Math.hypot(dx, dy) || 1;
        let ux = dx / dist; let uy = dy / dist;

        for (let id in players) {
            if (id === socket.id) continue;
            let tp = players[id];
            if (tp.hp <= 0 || tp.isAdmin) continue;

            let tx = tp.x - p.x; let ty = tp.y - p.y;
            let dot = tx * ux + ty * uy; // 내적 (진행 방향 투영 거리)
            let perp = Math.abs(tx * uy - ty * ux); // 외적 (수직 거리)

            let hit = false;
            let damage = 20;

            if (data.skill === 'Q' || data.skill === 'R') {
                if (dot > 0 && perp < 60) hit = true; // 직선 공격
            } else if (data.skill === 'E') {
                if (Math.hypot(tx, ty) < 200) hit = true; // 반경 200 광역 공격
            }

            if (hit) {
                tp.hp -= damage;
                processDeath(tp, p);
            }
        }
        io.emit('stateUpdate', players);
    });

    // 4. 게임 종료
    socket.on('disconnect', () => {
        let p = players[socket.id];
        if (p) {
            // 정보 즉시 강제 병합
            if (userDB[p.name]) {
                userDB[p.name].kc = p.kc;
                userDB[p.name].inventory = p.inventory;
                userDB[p.name].jailTime = p.jailTime;
                userDB[p.name].friends = p.friends;
                userDB[p.name].followers = p.followers;
            }
            console.log(`[퇴장] ${p.name} (데이터 자동저장 적용)`);
            delete players[socket.id];
            io.emit('stateUpdate', players);
        }
    });

    // -- 맵(씬) 전환 시스템 --
    socket.on('changeScene', (sceneName) => {
        if (players[socket.id]) {
            players[socket.id].scene = sceneName;
            io.emit('stateUpdate', players);
        }
    });

    // -- 데이터 초기화 --
    socket.on('resetData', async () => {
        let p = players[socket.id];
        if (p) {
            try {
                await User.deleteOne({ name: p.name }); // DB 초기화
            } catch (e) { console.error(e); }

            userDB[p.name] = { kc: 100, inventory: {}, jailTime: 0, friends: [], followers: 0 };
            p.kc = 100; p.inventory = {}; p.jailTime = 0; p.friends = []; p.followers = 0;
            io.emit('stateUpdate', players);
        }
    });
});

// --- 오토 세이브 (10초 주기, DB와 동기화) ---
setInterval(async () => {
    try {
        for (let name in userDB) {
            await User.findOneAndUpdate({ name: name }, { $set: userDB[name] }, { upsert: true });
        }

        const currentKeys = Object.keys(farmTiles);
        await World.deleteMany({ key: { $nin: currentKeys } });

        for (let key in farmTiles) {
            let t = farmTiles[key];
            await World.findOneAndUpdate({ key: key }, { $set: t }, { upsert: true });
        }
    } catch (err) {
        console.error("MongoDB 자동저장 에러:", err);
    }
}, 10000);

// 안전한 서버 종료 처리 (강제 종료 시에도 데이터 손실 최소화)
async function saveOnExit() {
    console.log("서버를 종료합니다. MongoDB 최종 데이터 세이브 중...");
    try {
        for (let name in userDB) {
            await User.updateOne({ name: name }, { $set: userDB[name] }, { upsert: true });
        }
        for (let key in farmTiles) {
            await World.updateOne({ key: key }, { $set: farmTiles[key] }, { upsert: true });
        }
        console.log("MongoDB 세이브 완료!");
    } catch (err) {
        console.error("종료 세이브 에러:", err);
    }
    process.exit(0);
}

process.on('SIGINT', saveOnExit);
process.on('SIGTERM', saveOnExit);

server.listen(3000, () => {
    console.log('🥝 키위월드 서버 가동 중 (DB 로드 완료)!');
});