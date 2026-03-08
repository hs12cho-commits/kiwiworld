// --- 게임 환경 설정 ---
// Github Pages 등 프론트엔드 전용 호스팅 시 백엔드 주소를 입력해 주어야 합니다.
// 로컬 테스트 시에는 동일 호스트이므로 빈 문자열로 연결합니다.
const BACKEND_URL = window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1'
    ? ''
    : 'https://the-kiwi.onrender.com'; // 보스: 실제 Render/Glitch 등 백엔드 주소로 변경하세요!

const socket = io(BACKEND_URL);

const canvas = document.getElementById('gameCanvas');
const ctx = canvas.getContext('2d');

function resize() {
    canvas.width = window.innerWidth;
    canvas.height = window.innerHeight;
}
window.addEventListener('resize', resize);
resize();

// --- BGM & SFX 설정 ---
let sfxEnabled = true;
let sfxVolume = 0.5;

const bgm = new Audio('https://cdn.pixabay.com/download/audio/2022/03/15/audio_2c9bc741b6.mp3'); // 평화로운 느낌의 임시 BGM
bgm.loop = true;
bgm.volume = 0.2;

// 효과음 풀 (브라우저 정책 우회 및 동시재생을 위해 여러 개 준비)
const hitSounds = [
    new Audio('https://cdn.pixabay.com/download/audio/2022/03/15/audio_c8b81710bd.mp3'),
    new Audio('https://cdn.pixabay.com/download/audio/2022/03/15/audio_c8b81710bd.mp3'),
    new Audio('https://cdn.pixabay.com/download/audio/2022/03/15/audio_c8b81710bd.mp3')
];
let hitSoundIdx = 0;

function playHitSound() {
    if (!sfxEnabled) return;
    let s = hitSounds[hitSoundIdx];
    s.volume = sfxVolume;
    s.currentTime = 0;
    s.play().catch(() => { });
    hitSoundIdx = (hitSoundIdx + 1) % hitSounds.length;
}

function playBGM() {
    bgm.play().catch(() => {
        window.addEventListener('click', () => bgm.play(), { once: true });
        window.addEventListener('keydown', () => bgm.play(), { once: true });
    });
}

// 환경설정 UI 브릿지 함수
window.updateGameAudioSettings = function (bgmOn, bgmVol, sfxOn, sfxVol) {
    if (bgmOn) {
        bgm.volume = bgmVol;
        bgm.play().catch(() => { });
    } else {
        bgm.pause();
    }
    sfxEnabled = sfxOn;
    sfxVolume = sfxVol;
};

// 1. UI를 통한 게임 시작 호출 (index.html에서 브릿지)
window.startGameFromUI = function (name, character) {
    localStorage.setItem('kiwi_name', name);
    localStorage.setItem('kiwi_char', character);

    socket.emit('joinGame', { name: name, character: character });
    playBGM();
};

let currentScene = 'plaza'; // 초기 맵: 광장

// --- 게임 변수 ---
let playersData = {};
let localPlayers = {}; // 젤리 물리엔진용 로컬 상태
let farmData = {}; // 농장 타일 데이터
let myX = 0; // 시작 지점을 광장 중앙(0, 0)으로
let myY = 0;
let cameraX = 0;
let cameraY = 0;
const keys = {};

// --- 💬 채팅 시스템 (절대 고장 안 나는 전송 버튼 강제 투입!) ---
const chatInput = document.getElementById('chatInput');
const messagesDiv = document.getElementById('messages');

let isEmpActive = false;
let slotEmojis = ['🍒', '🔔', '🍉', '🍋', '🍇', '💎', '💩'];
let hitEffects = [];
let localComboState = 0;
let activeSkills = [];
let activeDomain = null;
let mouseX = 0;
let mouseY = 0;
let isStunned = false;

// 미니게임 상태
let raceData = null;
let slotLeverY = 0;
let isDraggingLever = false;

// 키위 체스 상태
let showChess = false;
let chessPieces = [];
let draggingPiece = null;
let dragStartX = 0, dragStartY = 0;

function initChessBoard() {
    chessPieces = [];
    const syms = ['♜', '♞', '♝', '♛', '♚', '♝', '♞', '♜'];
    for (let i = 0; i < 8; i++) {
        chessPieces.push({ id: `b_p_${i}`, x: 100 + i * 50, y: 100, type: '♟', team: 'b', scale: 1 });
        chessPieces.push({ id: `b_${i}`, x: 100 + i * 50, y: 50, type: syms[i], team: 'b', scale: 1 });
        chessPieces.push({ id: `w_p_${i}`, x: 100 + i * 50, y: 400, type: '♙', team: 'w', scale: 1 });
        chessPieces.push({ id: `w_${i}`, x: 100 + i * 50, y: 450, type: syms[i], team: 'w', scale: 1 });
    }
}
initChessBoard();

window.addEventListener('mousemove', (e) => {
    mouseX = e.clientX + cameraX - canvas.width / 2;
    mouseY = e.clientY + cameraY - canvas.height / 2;
});

// [강제 처방 1] HTML 설정 싹 다 무시하고 채팅창 항상 보이게 고정!
chatInput.style.display = 'inline-block';
chatInput.style.visibility = 'visible';
chatInput.style.width = '75%';

// [강제 처방 2] 채팅창 옆에 '전송' 버튼을 강제로 만들어 붙임!
const sendBtn = document.createElement('button');
sendBtn.innerText = '전송';
sendBtn.style.cssText = 'width: 20%; background: #8bc34a; border: none; padding: 8px; margin-left: 5px; font-weight: bold; cursor: pointer; border-radius: 3px;';
chatInput.parentNode.insertBefore(sendBtn, chatInput.nextSibling);

// 메시지 보내는 핵심 함수
function sendMessage() {
    const msg = chatInput.value.trim();
    if (msg) {
        socket.emit('chatMessage', msg);
    }
    chatInput.value = '';
    chatInput.blur(); // 커서 빼기 (다시 WASD 이동 가능하게)
    window.focus();
    for (let k in keys) keys[k] = false; // 이동키 꼬임 초기화
}

// 1. 폼(Form) 전송으로 인한 "새로고침 버그" 완벽 차단!
const form = chatInput.closest('form');
if (form) {
    form.addEventListener('submit', (e) => {
        e.preventDefault(); // 새로고침 진짜 멈춰!
        sendMessage();
    });
}

// 2. 마우스로 [전송] 버튼 클릭했을 때
sendBtn.addEventListener('click', (e) => {
    e.preventDefault();
    sendMessage();
});

// 3. 엔터키 누를 때 (커서 넣기 & 보내기) 및 F5 (관리자)
window.addEventListener('keydown', (e) => {
    let key = e.key.toUpperCase();

    if (key === 'F5') {
        e.preventDefault(); // 기본 새로고침 방지
        let pwd = prompt("관리자 비밀번호를 입력하세요:");
        if (pwd) socket.emit('adminLogin', pwd);
        return;
    }

    if (key === 'R') {
        if (document.activeElement === chatInput) return;
        let distNPC = Math.hypot(myX - 0, myY - (-300));
        if (distNPC < 150) socket.emit('robShop');
    }

    if (key === 'E') {
        // 인벤에 있는 EMP 사용, 캐릭터 스킬 E랑 겹칠 수 있으나 우선 인벤토리 EMP 체크
        if (document.activeElement === chatInput) return;
        let me = playersData[socket.id];
        if (me && me.inventory && me.inventory['EMP 수류탄'] > 0) {
            socket.emit('useItem', 'EMP 수류탄');
        } else {
            // 아이템 없으면 캐릭터 스킬 E 쏨
            socket.emit('useSkill', { skill: 'E', x: mouseX, y: mouseY });
        }
    }

    if (key === 'ESCAPE' || e.key === 'Escape') {
        if (showChess) {
            showChess = false;
            if (document.activeElement) document.activeElement.blur();
            for (let k in keys) keys[k] = false;
            return;
        }
    }

    // 스킬 단축키
    if (['Q', 'W', 'R', 'G', '1', '2', '3', '4', '5', '6', '7', '8', '9', '0'].includes(key) && !showChess) {
        if (document.activeElement === chatInput) return;
        socket.emit('useSkill', { skill: key, x: mouseX, y: mouseY });
    }

    if (e.key === ' ') {
        if (document.activeElement === chatInput) return;
        if (showChess) return;
        e.preventDefault(); // 스페이스바 화면 스크롤 방지

        // --- 건물 들어가기 / 포탈 시스템 ---
        if (currentScene === 'plaza') {
            if (Math.hypot(myX - 800, myY - 100) < 80) { // 카지노 건물 앞의 입장 포탈
                currentScene = 'casino';
                myX = 0; myY = 300; // 카지노 내부 진입
                socket.emit('changeScene', currentScene);
                socket.emit('move', { x: myX, y: myY });
                return;
            }
        } else if (currentScene === 'casino') {
            if (Math.hypot(myX - 0, myY - 300) < 80) { // 카지노 바깥 출구
                currentScene = 'plaza';
                myX = 800; myY = 150;
                socket.emit('changeScene', currentScene);
                socket.emit('move', { x: myX, y: myY });
                return;
            }
            if (Math.hypot(myX - 800, myY - (-300)) < 80) { // 카지노 내부 1시방향 지하 투기장 입구
                currentScene = 'arena';
                myX = 0; myY = 300; // 격투장 내부 진입
                socket.emit('changeScene', currentScene);
                socket.emit('move', { x: myX, y: myY });
                // 격투장 진입 시 캐릭터 선택 UI 표시
                document.getElementById('arenaCharSelect').style.display = 'block';
                return;
            }
        } else if (currentScene === 'arena') {
            if (Math.hypot(myX - 0, myY - 300) < 80) { // 격투장 출구 -> 카지노로
                currentScene = 'casino';
                myX = 800; myY = -250;
                socket.emit('changeScene', currentScene);
                socket.emit('move', { x: myX, y: myY });
                return;
            }
        }

        let shop = document.getElementById('shopPanel');
        let casino = document.getElementById('casinoPanel');
        let distNPC = Math.hypot(myX - 0, myY - (-300));
        let distCasino = Math.hypot(myX - 800, myY - 0); // 옛날 슬롯머신 좌표
        let distChess = Math.hypot(myX - 900, myY - 150); // 옛날 체스 테이블 위치

        if (currentScene === 'plaza' && distNPC < 150) {
            shop.style.display = shop.style.display === 'none' ? 'block' : 'none';
            // 상점 창이 뜨면 포커스 제거하여 클릭 인식 문제 해결
            if (document.activeElement) document.activeElement.blur();
        } else if (currentScene === 'casino' && distChess < 100) {
            showChess = true;
            casino.style.display = 'none';
        } else if (currentScene === 'casino' && distCasino < 150) {
            casino.style.display = casino.style.display === 'none' ? 'block' : 'none';
        } else {
            shop.style.display = 'none';
            casino.style.display = 'none';
            // 2. 농장 밭인지 통신
            if (currentScene === 'plaza') {
                let tx = Math.floor(myX / 60) * 60;
                let ty = Math.floor(myY / 60) * 60;
                let key = `${tx},${ty}`;
                if (farmData[key]) {
                    socket.emit('harvest', { x: myX, y: myY });
                } else {
                    let me = playersData[socket.id];
                    if (me && me.inventory) {
                        let seed = Object.keys(me.inventory).find(k => k.includes('씨앗') && me.inventory[k] > 0);
                        if (seed) socket.emit('plantSeed', { x: myX, y: myY, seed: seed });
                    }
                }
            }
        }
        return;
    }

    if (e.key === 'Enter') {
        if (document.activeElement === chatInput) {
            if (e.isComposing) {
                setTimeout(sendMessage, 10);
                return;
            }
            e.preventDefault();
            sendMessage();
        } else {
            e.preventDefault();
            chatInput.focus();
        }
    } else if (document.activeElement !== chatInput) {
        keys[e.key.toLowerCase()] = true; // 이동키 저장
    }
});

// 전투 로직 (마우스 클릭)
window.addEventListener('mousedown', (e) => {
    if (document.activeElement === chatInput) return;
    if (e.button !== 0) return; // 좌클릭 평타

    let worldX = e.clientX + cameraX - canvas.width / 2;
    let worldY = e.clientY + cameraY - canvas.height / 2;

    // 3단 콤보 모션 인덱스 (0, 1, 2)
    localComboState = (localComboState + 1) % 3;
    let radius = localComboState === 2 ? 40 : 20; // 막타는 크게
    let color = localComboState === 2 ? 'rgba(255, 50, 50, ' : 'rgba(255, 255, 255, ';
    hitEffects.push({ x: worldX, y: worldY, r: radius, c: color, life: 10, maxLife: 10 });

    // 내 캐릭터 반동 젤리 스쿼시 (타격감)
    if (localPlayers[socket.id]) {
        localPlayers[socket.id].scaleX = 1.3 + localComboState * 0.2;
        localPlayers[socket.id].scaleY = 0.7 - localComboState * 0.1;
    }

    // 타격 판정 (내 시야 반경 내에서 마우스 위치 근처 대상)
    let hitSomeone = false;
    if (Math.hypot(worldX - myX, worldY - myY) < 200) {
        for (let id in playersData) {
            if (id === socket.id) continue; // 나 자신은 제외
            let p = playersData[id];
            if (p.hp > 0 && Math.hypot(p.x - worldX, p.y - worldY) < 60 && p.scene === currentScene) {
                // 타격 성공
                hitSomeone = true;
                if (localPlayers[id]) {
                    localPlayers[id].scaleX = 1.5;
                    localPlayers[id].scaleY = 0.5;
                    // 작은 오프셋 흔들림
                    localPlayers[id].x += (Math.random() - 0.5) * 20;
                    localPlayers[id].y += (Math.random() - 0.5) * 20;
                }
                socket.emit('attackPlayer', { targetId: id });
                break; // 평타는 한명만
            }
        }
    }

    // 허공에 휘두르든 맞추든 효과음 재생
    playHitSound();
});

// 슬롯머신 레버 드래그 구현 (카지노 근처일 때만)
window.addEventListener('mousedown', (e) => {
    // UI 로직 분기
    if (showChess) {
        let cx = e.clientX - canvas.width / 2 + 300; // 체스판 보정 좌표
        let cy = e.clientY - canvas.height / 2 + 300;

        // 체스 기물 클릭 판정
        for (let i = chessPieces.length - 1; i >= 0; i--) {
            let p = chessPieces[i];
            if (e.clientX > p.x && e.clientX < p.x + 50 && e.clientY > p.y - 40 && e.clientY < p.y + 10) {
                draggingPiece = p;
                dragStartX = e.clientX;
                dragStartY = e.clientY;
                // 젤리처럼 늘어나는 초기 텐션
                p.scale = 1.3;
                break;
            }
        }
        return;
    }

    let distCasino = Math.hypot(myX - 800, myY - 0);
    if (distCasino < 150) {
        let worldX = e.clientX + cameraX - canvas.width / 2;
        let worldY = e.clientY + cameraY - canvas.height / 2;
        // 레버 히트박스 대략 (880, -30) 근처
        if (worldX > 850 && worldX < 920 && worldY > -80 && worldY < 50) {
            isDraggingLever = true;
        }
    }
});

window.addEventListener('mousemove', (e) => {
    if (draggingPiece) {
        draggingPiece.x = e.clientX - 25;
        draggingPiece.y = e.clientY + 15;
        draggingPiece.scale = 1.1; // 드래그 중인 젤리 상태
    }

    if (isDraggingLever) {
        let worldY = e.clientY + cameraY - canvas.height / 2;
        slotLeverY = Math.max(0, Math.min(100, worldY - (-30))); // 레버를 아래로 당김 (0~100)
    }
});

window.addEventListener('mouseup', (e) => {
    if (draggingPiece) {
        // 착지 시 바운스 볼 효과
        let p = draggingPiece;
        p.scale = 0.5; // 납작
        setTimeout(() => p.scale = 1.2, 100);
        setTimeout(() => p.scale = 1.0, 200);

        // 스냅 투 그리드 (50px 씩)
        p.x = Math.round((e.clientX - 25) / 50) * 50;
        p.y = Math.round((e.clientY + 15) / 50) * 50;
        p.x = Math.max(100, Math.min(450, p.x));
        p.y = Math.max(50, Math.min(450, p.y));

        draggingPiece = null;
    }

    if (isDraggingLever) {
        isDraggingLever = false;
        if (slotLeverY > 80) { // 끝까지 당겼으면 스핀
            socket.emit('spinSlot');
        }
        // 탄성 회복 애니메이션 (간이)
        let goBack = setInterval(() => {
            slotLeverY *= 0.7;
            if (slotLeverY < 1) {
                slotLeverY = 0;
                clearInterval(goBack);
            }
        }, 30);
    }
});

window.addEventListener('keyup', (e) => {
    if (document.activeElement !== chatInput) {
        keys[e.key.toLowerCase()] = false;
    }
});

// 쿨타임 관리
let skillCooldowns = { Q: 0, R: 0, E: 0, DOMAIN: 0 };
const CD_TIMES = { Q: 1000, R: 3000, E: 10000, DOMAIN: 30000 };

window.addEventListener('keydown', (e) => {
    let key = e.key.toUpperCase();
    if (['Q', 'W', 'R', 'G', '1', '2', '3', '4', '5', '6', '7', '8', '9', '0'].includes(key) && !showChess) {
        if (document.activeElement === chatInput) return;

        let now = Date.now();
        if (key === 'Q' || key === 'R' || key === 'E') {
            if (now < skillCooldowns[key]) {
                return; // 쿨타임 중
            }
            skillCooldowns[key] = now + CD_TIMES[key];
        } else if (key === 'G') {
            if (now < skillCooldowns.DOMAIN) return;
            skillCooldowns.DOMAIN = now + CD_TIMES.DOMAIN;
        }

        socket.emit('useSkill', { skill: key, x: mouseX, y: mouseY });
    }
});


// 서버에서 온 채팅 띄우기
socket.on('chatMessage', (data) => {
    const msgEl = document.createElement('div');
    msgEl.innerHTML = `<span style="color:#a8ffa8">[${data.name}]</span> ${data.message}`;
    if (messagesDiv) {
        messagesDiv.appendChild(msgEl);
        messagesDiv.scrollTop = messagesDiv.scrollHeight;
    }
});

// --- 그리기 설정 ---
// 이모지 폴백 대신 이미지 스프라이트 우선 적용
const imagesToLoad = ["키위", "알파카", "푸른 아홀로틀", "쿼카", "대파", "김고질라", "푸딩", "인간"];
const charImages = {};

imagesToLoad.forEach(name => {
    let img = new Image();
    // Assets 폴더에 있는 진짜 이미지를 불러옵니다. (없으면 엑스박스나 투명하게 보일 수 있음)
    img.src = `assets/${name}.png`;
    charImages[name] = img;
});

socket.on('joinSuccess', (myInfo) => {
    socket.emit('move', { x: myX, y: myY });
    requestAnimationFrame(gameLoop);
});

socket.on('adminSuccess', () => {
    document.getElementById('adminPanel').style.display = 'block';
});

socket.on('banned', () => {
    alert("🚨 접근이 차단되었습니다.");
    window.location.reload();
});

socket.on('slotResult', (res) => {
    let display = document.getElementById('slotDisplay');
    if (display) {
        display.innerText = `${slotEmojis[res.n1]} ${slotEmojis[res.n2]} ${slotEmojis[res.n3]}`;
    }
});

socket.on('stunEvent', (duration) => {
    isStunned = true;
    setTimeout(() => { isStunned = false; }, duration);
});

socket.on('raceUpdate', (data) => {
    raceData = data;
});

socket.on('empEvent', (active) => {
    isEmpActive = active;
    if (active) {
        bgm.playbackRate = 0.5;
        document.body.style.filter = "invert(1) hue-rotate(180deg) blur(2px) contrast(200%)";
    } else {
        bgm.playbackRate = 1.0;
        document.body.style.filter = "none";
    }
});

socket.on('skillEffect', (data) => {
    activeSkills.push({ ...data, life: 20, maxLife: 20 });
});

socket.on('domainExpansion', (data) => {
    activeDomain = data;
    bgm.playbackRate = 0.3; // 웅장한 느린 템포 연출
    setTimeout(() => {
        activeDomain = null;
        bgm.playbackRate = isEmpActive ? 0.5 : 1.0;
    }, 5000);
});

socket.on('stateUpdate', (serverPlayers) => {
    playersData = serverPlayers;
    updateUI();
});

socket.on('farmUpdate', (data) => {
    farmData = data;
});

function updateUI() {
    const ul = document.getElementById('playersUl');
    const myStatus = document.getElementById('myStatus');
    if (!ul || !myStatus) return;

    ul.innerHTML = '';

    // 내 정보 업데이트
    let me = playersData[socket.id];
    if (me) {
        myStatus.innerText = `KC: ${me.kc} | 팔로워: ${me.followers}`;

        const invList = document.getElementById('inventoryList');
        if (invList) {
            let items = Object.entries(me.inventory || {}).filter(([k, v]) => v > 0);
            if (items.length > 0) {
                invList.innerHTML = items.map(([k, v]) => `<div>${k}: ${v}개</div>`).join('');
            } else {
                invList.innerHTML = '인벤토리가 비어 있습니다.';
            }
        }
    }

    // 인싸 랭킹 (팔로워 순서대로 정렬)
    let sorted = Object.values(playersData).sort((a, b) => b.followers - a.followers);
    sorted.forEach(p => {
        let li = document.createElement('li');
        li.innerHTML = `<span>${emojiMap[p.character] || "❓"} ${p.name} ${p.isAdmin ? '👑' : ''}</span> <span>💖${p.followers}</span>`;
        // 클릭 시 친추 (자기 자신은 제외)
        li.onclick = () => {
            if (p.id !== socket.id) {
                if (confirm(`${p.name}님을 친구 추가(팔로우) 하시겠습니까?\n(수락 시 상대방에게 텔레포트 합니다)`)) {
                    socket.emit('addFriend', p.id);
                    // 텔레포트 기능
                    myX = p.x;
                    myY = p.y;
                    socket.emit('move', { x: myX, y: myY });
                }
            }
        };
        ul.appendChild(li);
    });
}

function gameLoop() {
    ctx.fillStyle = '#6ab04c'; // 잔디 배경
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    // 카메라 부드러운 추적
    cameraX += (myX - cameraX) * 0.1;
    cameraY += (myY - cameraY) * 0.1;

    ctx.save();
    // 내 캐릭터가 화면 중앙에 오도록 캔버스 이동
    ctx.translate(canvas.width / 2 - cameraX, canvas.height / 2 - cameraY);

    // 맵 그리드 (카메라 영역에만 그리기)
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.1)';
    ctx.lineWidth = 1;
    let tileSize = 60;
    let startX = Math.floor((cameraX - canvas.width / 2) / tileSize) * tileSize;
    let endX = startX + canvas.width + tileSize * 2;
    let startY = Math.floor((cameraY - canvas.height / 2) / tileSize) * tileSize;
    let endY = startY + canvas.height + tileSize * 2;

    for (let x = startX; x < endX; x += tileSize) {
        ctx.beginPath(); ctx.moveTo(x, startY); ctx.lineTo(x, endY); ctx.stroke();
    }
    for (let y = startY; y < endY; y += tileSize) {
        ctx.beginPath(); ctx.moveTo(startX, y); ctx.lineTo(endX, y); ctx.stroke();
    }

    // --- 환경 / 상점 / 광장 구조물 렌더링 ---
    if (currentScene === 'plaza') {
        // 광장 존 (회색 바닥)
        ctx.fillStyle = '#95a5a6';
        ctx.fillRect(-300, -300, 600, 600);

        // 대파 동상 (0, 0 주변)
        ctx.font = '80px Arial';
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText('🥬', 0, 0);
        ctx.font = '20px Arial'; ctx.fillStyle = 'white';
        ctx.fillText('대파 동상', 0, 50);

        // 상점 NPC 위치 (0, -300) 근처
        ctx.font = '60px Arial';
        ctx.fillText('🐹', 0, -250);
        ctx.font = '16px Arial'; ctx.fillStyle = 'yellow';
        ctx.fillText('쿼카 상점 (Space / R 털기)', 0, -200);

        // 지하 주차장 입구
        ctx.fillStyle = '#34495e';
        ctx.fillRect(150, 150, 100, 100);
        ctx.font = '14px Arial'; ctx.fillStyle = 'white';
        ctx.fillText('지하 주차장', 200, 200);
        ctx.fillText('(낡은 로드롤러)', 200, 220);

        // 카지노 건물 외벽 (800, 0)
        if (currentScene === 'plaza') {
            ctx.fillStyle = '#2c3e50';
            ctx.fillRect(700, -100, 200, 200);
            ctx.font = '40px Arial'; ctx.fillStyle = '#f1c40f';
            ctx.fillText('🎰 카지노 건물', 800, -50);
            ctx.fillStyle = 'rgba(255,255,0,0.5)';
            ctx.fillRect(760, 50, 80, 50); // 문
            ctx.font = '16px Arial'; ctx.fillStyle = 'white';
            ctx.fillText('입장 (Space)', 800, 80);
        }

        // 지하 격투장 건물 외벽 (-400, 0)
        ctx.fillStyle = '#8e44ad';
        ctx.fillRect(-500, -100, 200, 200);
        ctx.font = '40px Arial'; ctx.fillStyle = 'white';
        ctx.fillText('⚔️ 지하 격투장', -400, -50);
        ctx.fillStyle = 'rgba(255,0,0,0.5)';
        ctx.fillRect(-440, 50, 80, 50); // 문
        ctx.fillText('입장 (Space)', -400, 80);

        // 농작물 타일 렌더링
        for (let key in farmData) {
            let tile = farmData[key];
            let parts = key.split(',');
            let tx = parseInt(parts[0]);
            let ty = parseInt(parts[1]);

            // 밭 흙 색상
            ctx.fillStyle = '#8d6e63';
            ctx.fillRect(tx, ty, 60, 60);

            let elapsed = Date.now() - tile.plantedAt;
            let progress = Math.min(elapsed / tile.duration, 1);

            ctx.font = `${20 + progress * 20}px Arial`;
            let cropEmoji = tile.type.includes('밀') ? '🌾' : (tile.type.includes('토마토') ? '🍅' : '🪴');
            ctx.fillText(cropEmoji, tx + 30, ty + 30);

            // 자라는 진행도 바
            ctx.fillStyle = 'black';
            ctx.fillRect(tx + 5, ty + 50, 50, 5);
            ctx.fillStyle = progress >= 1 ? '#00e676' : '#ffeb3b';
            ctx.fillRect(tx + 5, ty + 50, 50 * progress, 5);
        }
    } else if (currentScene === 'casino') {
        // 카지노 실내 바닥
        ctx.fillStyle = '#c0392b';
        ctx.fillRect(-200, -400, 1200, 800);

        ctx.font = '40px Arial'; ctx.fillStyle = 'white';
        ctx.fillText('⬇️ 밖으로 (Space)', 0, 300);
        ctx.fillStyle = 'rgba(255,255,255,0.3)';
        ctx.fillRect(-50, 250, 100, 50);

        // 지하 투기장 입구 (우측 상단)
        ctx.fillStyle = '#8e44ad';
        ctx.fillRect(700, -350, 200, 200);
        ctx.font = '30px Arial'; ctx.fillStyle = 'white';
        ctx.fillText('⚔️ 지하 투기장 문', 800, -250);
        ctx.fillStyle = 'rgba(0,0,0,0.5)';
        ctx.fillRect(760, -200, 80, 50);
        ctx.font = '16px Arial'; ctx.fillStyle = 'yellow';
        ctx.fillText('계단 (Space)', 800, -170);

        // 카지노 구조물 렌더링 (800, 0 -> 400, 0 중앙으로)
        ctx.font = '80px Arial';
        ctx.textAlign = 'center';
        ctx.fillText('🎰', 400, -50);
        ctx.font = '20px Arial'; ctx.fillStyle = 'white';
        ctx.fillText('카지노 (Space)', 400, 20);

        // 체스 테이블 (500, 150)
        ctx.fillStyle = '#f39c12';
        ctx.fillRect(460, 110, 80, 80);
        ctx.font = '30px Arial';
        ctx.fillText('♟', 500, 160);
        ctx.font = '16px Arial'; ctx.fillStyle = 'yellow';
        ctx.fillText('키위 체스 (Space)', 500, 210);

        // 카지노 슬롯 레버 렌더링 (450, -30)
        ctx.strokeStyle = '#7f8c8d';
        ctx.lineWidth = 15;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(450, -30);
        ctx.lineTo(450, -30 + slotLeverY);
        ctx.stroke();
        ctx.fillStyle = '#e74c3c';
        ctx.beginPath();
        ctx.arc(450, -30 + slotLeverY, 15, 0, Math.PI * 2);
        ctx.fill();
        ctx.font = '12px Arial'; ctx.fillStyle = 'white';
        ctx.fillText('드래그 당기기', 450, 0 + slotLeverY);
    } else if (currentScene === 'arena') {
        // 투기장 실내 바닥
        ctx.fillStyle = '#2c3e50';
        ctx.fillRect(-400, -400, 800, 800);
        ctx.strokeStyle = '#e74c3c'; ctx.lineWidth = 5;
        ctx.strokeRect(-350, -350, 700, 700);

        ctx.font = '80px Arial'; ctx.fillStyle = 'white';
        ctx.fillText('⚔️', 0, 0);

        ctx.font = '40px Arial'; ctx.fillStyle = 'white';
        ctx.fillText('⬇️ 격투장 출구 (Space)', 0, 300);
        ctx.fillStyle = 'rgba(255,255,255,0.3)';
        ctx.fillRect(-50, 250, 100, 50);
    }

    // 타격 이펙트
    for (let i = hitEffects.length - 1; i >= 0; i--) {
        let fx = hitEffects[i];
        ctx.beginPath();
        ctx.arc(fx.x, fx.y, fx.r + (fx.maxLife - fx.life) * 2, 0, Math.PI * 2);
        ctx.fillStyle = fx.c + `${fx.life / fx.maxLife})`;
        ctx.fill();
        fx.life--;
        if (fx.life <= 0) hitEffects.splice(i, 1);
    }

    // 스킬 이펙트 렌더링
    for (let i = activeSkills.length - 1; i >= 0; i--) {
        let sk = activeSkills[i];
        sk.life--;
        ctx.save();
        ctx.globalAlpha = sk.life / sk.maxLife;
        ctx.lineWidth = 15;

        if (sk.skill === 'Q' || sk.skill === 'R') {
            ctx.strokeStyle = sk.char === '고죠 사토루' ? '#9b59b6' : '#e74c3c';
            ctx.beginPath();
            ctx.moveTo(sk.startX, sk.startY);
            let dx = sk.targetX - sk.startX; let dy = sk.targetY - sk.startY;
            let dist = Math.hypot(dx, dy) || 1;
            ctx.lineTo(sk.startX + (dx / dist) * 800, sk.startY + (dy / dist) * 800);
            ctx.stroke();

            ctx.font = '60px Arial';
            ctx.fillText(sk.char === '고죠 사토루' ? '🟣' : '🔪', sk.startX + (dx / dist) * 150, sk.startY + (dy / dist) * 150);
        } else if (sk.skill === 'E') {
            ctx.fillStyle = sk.char === '고죠 사토루' ? 'rgba(52, 152, 219, 0.5)' : 'rgba(231, 76, 60, 0.5)';
            ctx.beginPath();
            ctx.arc(sk.startX, sk.startY, 250, 0, Math.PI * 2);
            ctx.fill();
            ctx.font = '80px Arial';
            ctx.fillText(sk.char === '고죠 사토루' ? '🌀' : '🔥', sk.startX, sk.startY - 100);
        } else {
            ctx.font = '50px Arial';
            ctx.fillText('🐕', sk.targetX, sk.targetY);
        }
        ctx.restore();

        if (sk.life <= 0) activeSkills.splice(i, 1);
    }

    let speed = 5;
    let moved = false;
    let oldX = myX;
    let oldY = myY;

    // ⭐ 커서가 채팅창에 없을 때만 움직이게!
    if (document.activeElement !== chatInput) {
        if (isStunned) {
            // 스턴 상태에서는 움직임 불가
        } else {
            if (keys['w'] || keys['arrowup']) { myY -= speed; moved = true; }
            if (keys['s'] || keys['arrowdown']) { myY += speed; moved = true; }
            if (keys['a'] || keys['arrowleft']) { myX -= speed; moved = true; }
            if (keys['d'] || keys['arrowright']) { myX += speed; moved = true; }
        }
    }

    if (moved) socket.emit('move', { x: myX, y: myY });

    for (let id in playersData) {
        let p = playersData[id];
        if (p.scene !== currentScene) continue; // 다른 씬이면 렌더링 생략

        // 젤리 물리 로컬 상태 초기화
        if (!localPlayers[id]) {
            localPlayers[id] = { x: p.x, y: p.y, vx: 0, vy: 0, scaleX: 1, scaleY: 1 };
        }

        let lp = localPlayers[id];

        // 부드러운 이동 (Spring Physics)
        let dx = p.x - lp.x;
        let dy = p.y - lp.y;

        lp.vx = (lp.vx + dx * 0.15) * 0.75; // 탄성계수와 마찰력
        lp.vy = (lp.vy + dy * 0.15) * 0.75;

        lp.x += lp.vx;
        lp.y += lp.vy;

        // 속도에 따른 젤리 스쿼시/스트레치 (쫀득한 느낌)
        let speedSquared = lp.vx * lp.vx + lp.vy * lp.vy;
        let targetScaleX = 1;
        let targetScaleY = 1;

        if (speedSquared > 0.1) {
            // 늘어나고 줄어드는 효과
            targetScaleX = 1 + Math.abs(lp.vx) * 0.015 - Math.abs(lp.vy) * 0.005;
            targetScaleY = 1 + Math.abs(lp.vy) * 0.015 - Math.abs(lp.vx) * 0.005;
        }

        // 스케일에도 부드러운 보간 적용
        lp.scaleX += (targetScaleX - lp.scaleX) * 0.2;
        lp.scaleY += (targetScaleY - lp.scaleY) * 0.2;

        // 이모지 폴백을 제거하고 순수 이미지 스프라이트 렌더링
        ctx.save();
        ctx.translate(lp.x, lp.y);
        ctx.scale(lp.scaleX, lp.scaleY);

        let img = charImages[p.character];
        if (img && img.complete && img.naturalWidth > 0) {
            ctx.drawImage(img, -25, -25, 50, 50);
        } else {
            // 이미지가 없으면 오류 사각 박스 대신 간단한 도형이나 플레이스 홀더 텍스트 렌더링
            ctx.fillStyle = '#bdc3c7';
            ctx.beginPath();
            ctx.arc(0, 0, 25, 0, Math.PI * 2);
            ctx.fill();
            ctx.fillStyle = 'black';
            ctx.font = '12px Arial';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(p.character, 0, 0);
        }
        ctx.restore();

        // 닉네임 렌더링 (고정)
        ctx.font = 'bold 16px Arial';
        ctx.fillStyle = 'white';
        ctx.strokeStyle = 'black';
        ctx.lineWidth = 3;
        ctx.strokeText(p.name, lp.x, lp.y - 40);
        ctx.fillText(p.name, lp.x, lp.y - 40);

        // 체력 바
        if (p.maxHp && p.hp !== undefined) {
            ctx.fillStyle = 'red';
            ctx.fillRect(lp.x - 30, lp.y - 65, 60, 6);
            ctx.fillStyle = '#00e676';
            ctx.fillRect(lp.x - 30, lp.y - 65, 60 * (Math.max(0, p.hp) / p.maxHp), 6);
        }

        // 콤보 텍스트
        if (p.combo > 0) {
            ctx.fillStyle = '#ff9800';
            ctx.font = 'bold 20px Arial';
            ctx.fillText(`${p.combo} HIT!`, lp.x + 40, lp.y - 20);
        }

        // 범죄자일 경우 경찰차 추격 렌더링
        if (p.isWanted) {
            let px = lp.x - 50;
            let py = lp.y + 20;
            ctx.font = '40px Arial';
            ctx.fillText('🚓', px, py);
            ctx.fillStyle = 'red';
            ctx.font = '12px Arial';
            ctx.fillText('삐뽀삐뽀', px, py - 30);

            // 내 캐릭터가 범죄자면 확률로 체포됨 (0.1% 확률 per frame)
            if (id === socket.id && Math.random() < 0.001) {
                socket.emit('arrested');
            }
        }
    }

    ctx.restore(); // 카메라 변환 종료 (HUD 렌더링을 위해 항상 필요)

    // 로어 (숨겨진 메시지 가끔 화면 지직거리며 출력)
    if (Math.random() < 0.0005) {
        ctx.save();
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.fillStyle = 'rgba(0,0,0,0.85)';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.fillStyle = 'white';
        ctx.font = '30px monospace';
        ctx.textAlign = 'center';
        ctx.fillText('... 동상 밑을 조심해 ...', canvas.width / 2, canvas.height / 2);
        ctx.restore();
    }

    // 영역 전개 (화면 전체 이펙트 렌더링 - 간소화 버전)
    if (activeDomain) {
        ctx.save();
        ctx.setTransform(1, 0, 0, 1, 0, 0);

        // 시야 차단 (블랙아웃)
        ctx.fillStyle = 'rgba(0, 0, 0, 0.95)';
        ctx.fillRect(0, 0, canvas.width, canvas.height);

        ctx.fillStyle = 'white';
        let dText = '🖤 영역 전개 🖤';
        if (activeDomain.char === '고죠 사토루') dText = '🤞 무량공처 🤞';
        else if (activeDomain.char === '료멘 스쿠나') dText = '⛩️ 복마어주자 ⛩️';

        ctx.font = 'bold 80px sans-serif';
        ctx.textAlign = 'center';

        // 텍스트 블러 글로우 효과
        ctx.shadowColor = 'rgba(255, 255, 255, 0.8)';
        ctx.shadowBlur = 20;
        ctx.fillText(dText, canvas.width / 2, canvas.height / 2);

        ctx.restore();
    }

    // 레이싱 상태 렌더링 HUD (카메라 상관 없이 스크린 고정, 카지노 내부에만 보임)
    if (raceData && currentScene === 'casino') {
        ctx.save();
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.fillStyle = 'rgba(0,0,0,0.7)';
        ctx.fillRect(50, 50, 300, 180);
        ctx.fillStyle = 'white';
        ctx.font = 'bold 16px Arial';
        ctx.textAlign = 'left';
        ctx.fillText('🏁 카지노 동물 레이싱 🏁', 60, 80);

        raceData.forEach((r, idx) => {
            let ry = 110 + idx * 30;
            ctx.fillStyle = 'gray';
            ctx.fillRect(60, ry, 200, 10);
            ctx.fillStyle = '#f1c40f';
            ctx.fillRect(60, ry, Math.min(200, r.progress * 2), 10);
            ctx.font = '16px Arial';
            ctx.fillText(r.emojis, 60 + Math.min(200, r.progress * 2), ry + 10);
        });

        // 10초 뒤 초기화 대기 중이면 레이스 숨김 (서버에서 주기적 전송 안 올 때 가림막)
        ctx.restore();
    }
    if (!raceData && Math.random() < 0.05) raceData = null; // 단순 클리어 훅

    // 스턴 렌더링HUD
    if (isStunned) {
        ctx.save();
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.fillStyle = 'rgba(156, 136, 255, 0.4)';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.fillStyle = 'white';
        ctx.font = 'bold 40px Arial';
        ctx.textAlign = 'center';
        ctx.fillText('💩 잭팟 실패! 스턴 중...', canvas.width / 2, 100);
        ctx.restore();
    }

    // 체스 미니게임 화면
    if (showChess) {
        ctx.save();
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.fillStyle = 'rgba(0,0,0,0.85)';
        ctx.fillRect(0, 0, canvas.width, canvas.height);

        ctx.font = 'bold 30px Arial';
        ctx.fillStyle = '#f1c40f';
        ctx.textAlign = 'center';
        ctx.fillText('🏆 카지노 1v1 키위 체스 🏆 (ESC로 닫기)', canvas.width / 2, 50);

        // 체스판 보드 그리기 (8x8)
        let bx = 100; let by = 50;
        let pSize = 50;
        for (let r = 0; r < 8; r++) {
            for (let c = 0; c < 8; c++) {
                ctx.fillStyle = (r + c) % 2 === 0 ? '#ecf0f1' : '#7f8c8d';
                ctx.fillRect(bx + c * pSize, by + r * pSize, pSize, pSize);
            }
        }

        // 기물 렌더링 (젤리 스케일 적용)
        for (let p of chessPieces) {
            ctx.save();
            ctx.translate(p.x + 25, p.y - 15);
            ctx.scale(1 / p.scale, p.scale); // 바운스 처리
            ctx.font = '40px Arial';
            ctx.fillStyle = p.team === 'w' ? 'black' : 'white'; // w기물은 검은색, b기물은 흰색 (폰트색)
            // 그림자를 주어 흰말/검은말 구분 명확히
            ctx.shadowColor = p.team === 'w' ? 'white' : 'black';
            ctx.shadowBlur = 4;
            ctx.fillText(p.type, 0, 15);
            ctx.restore();
        }

        ctx.restore();
        // 체스 화면일 때는 아바타나 이동을 막음
        return;
    }

    // 접속 종료된 플레이어 정리
    for (let id in localPlayers) {
        if (!playersData[id]) delete localPlayers[id];
    }

    // -- 미니맵 그리기 (상대 위치 표시) --
    const mmCanvas = document.getElementById('minimapCanvas');
    if (mmCanvas) {
        const mctx = mmCanvas.getContext('2d');
        mctx.fillStyle = '#2c3e50';
        mctx.fillRect(0, 0, mmCanvas.width, mmCanvas.height);

        let mapScale = 0.05; // 축소 비율
        let mmOffsetX = mmCanvas.width / 2;
        let mmOffsetY = mmCanvas.height / 2;

        for (let id in playersData) {
            let p = playersData[id];
            // 내 화면의 중심(myX, myY) 기준으로 상대적 위치 계산
            let mx = ((p.x - myX) * mapScale) + mmOffsetX;
            let my = ((p.y - myY) * mapScale) + mmOffsetY;

            mctx.fillStyle = (id === socket.id) ? '#8bc34a' : '#ffeb3b';
            mctx.beginPath();
            mctx.arc(mx, my, 4, 0, Math.PI * 2);
            mctx.fill();

            // 이름 첫 글자 표시
            mctx.fillStyle = 'white';
            mctx.font = '10px Arial';
            mctx.fillText(p.name[0], mx, my - 6);
        }
    }

    requestAnimationFrame(gameLoop);
}