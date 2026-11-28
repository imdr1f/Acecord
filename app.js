const firebaseConfig = {
    apiKey: "AIzaSyAR0Bf3VxU1FqiWw92thiANTXQUaJXOcXM",
    authDomain: "acecord-a4a9d.firebaseapp.com",
    projectId: "acecord-a4a9d",
    storageBucket: "acecord-a4a9d.firebasestorage.app",
    messagingSenderId: "814733611243",
    appId: "1:814733611243:web:fa524577c7973180e12eae",
    measurementId: "G-J7RVPX0VBL"
};

firebase.initializeApp(firebaseConfig);
const auth = firebase.auth();
const db = firebase.firestore();

const $ = (id) => document.getElementById(id);
let me = null;                 // { uid, username, userNumber }
let stopListening = null;

// Firebase logs in with email, so the username is turned into a fake email behind the scenes.
// No email is ever sent. (Keep this domain the same as in the Firestore rules.)
const toEmail = (u) => `${u.toLowerCase()}@chatroom.app`;

// ---------- Login / signup UI ----------
const keyWrap = $('key-wrap');

function showMsg(text) { $('auth-msg').textContent = text; }

function readInputs() {
    return { username: $('username').value.trim().toLowerCase(), password: $('password').value };
}

function inputsOk({ username, password }) {
    if (!/^[a-z0-9_]{3,20}$/.test(username)) {
        showMsg('Username: 3-20 characters, letters, numbers and _ only.');
        return false;
    }
    if (!password) { showMsg('Enter a password.'); return false; }
    return true;
}

async function run(action) {
    $('login-btn').disabled = true;
    $('signup-btn').disabled = true;
    try {
        await action();
        await enterChat();
        $('key').value = '';
        $('password').value = '';
        keyWrap.hidden = true;
    } catch (err) {
        showMsg(err.message || 'Something went wrong.');
    } finally {
        $('login-btn').disabled = false;
        $('signup-btn').disabled = false;
    }
}

// Login button (or pressing Enter)
$('auth-form').onsubmit = (e) => {
    e.preventDefault();
    showMsg('');
    keyWrap.hidden = true;
    $('key').value = '';
    const v = readInputs();
    if (!inputsOk(v)) return;
    run(() => logIn(v.username, v.password));
};

// Create Account button: first click asks for the key, second click signs up
$('signup-btn').onclick = () => {
    showMsg('');
    if (keyWrap.hidden) {
        keyWrap.hidden = false;
        $('key').focus();
        showMsg('Enter the access key, then click Create Account again.');
        return;
    }
    const v = readInputs();
    const key = $('key').value.trim();
    if (!inputsOk(v)) return;
    if (!key) { showMsg('Enter the access key.'); return; }
    run(() => signUp(v.username, v.password, key));
};

// ---------- Accounts ----------
async function signUp(username, password, key) {
    let cred;
    try {
        cred = await auth.createUserWithEmailAndPassword(toEmail(username), password);
    } catch (e) {
        if (e.code === 'auth/email-already-in-use') throw new Error('That username is taken.');
        if (e.code === 'auth/weak-password') throw new Error('Password must be at least 6 characters.');
        throw e;
    }

    // Joining: the database rules only allow this if the key is correct.
    try {
        await db.collection('members').doc(cred.user.uid).set({ key });
    } catch (e) {
        await cred.user.delete().catch(() => {});   // remove the account we just made
        if (e.code === 'permission-denied') throw new Error('Wrong access key.');
        throw e;
    }

    await createProfile(cred.user.uid, username);
}

async function logIn(username, password) {
    try {
        await auth.signInWithEmailAndPassword(toEmail(username), password);
    } catch (e) {
        if (['auth/invalid-credential', 'auth/wrong-password', 'auth/user-not-found', 'auth/invalid-login-credentials'].includes(e.code)) {
            throw new Error('Wrong username or password.');
        }
        if (e.code === 'auth/too-many-requests') throw new Error('Too many attempts. Try again later.');
        throw e;
    }
}

// Hands out the next user ID (1000, 1001, ...) and saves the profile in one step.
async function createProfile(uid, username) {
    const counterRef = db.collection('meta').doc('counter');
    const userRef = db.collection('users').doc(uid);
    await db.runTransaction(async (tx) => {
        const n = (await tx.get(counterRef)).data().n;
        tx.update(counterRef, { n: n + 1 });
        tx.set(userRef, { username, userNumber: n });
    });
}

// ---------- Chat ----------
// Grey default profile picture (drawn in code, no file needed)
const DEFAULT_AVATAR = 'data:image/svg+xml,' + encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">' +
    '<defs><clipPath id="c"><circle cx="50" cy="50" r="50"/></clipPath></defs>' +
    '<circle cx="50" cy="50" r="50" fill="#b8b8b8"/>' +
    '<circle cx="50" cy="38" r="17" fill="#f4f4f4"/>' +
    '<ellipse cx="50" cy="94" rx="36" ry="32" fill="#f4f4f4" clip-path="url(#c)"/></svg>'
);

const EMOJIS = '😀 😃 😄 😁 😆 😅 😂 🤣 🥲 😊 😇 🙂 🙃 😉 😌 😍 🥰 😘 😗 😙 😚 😋 😛 😜 🤪 😝 🤑 🤗 🤭 🤫 🤔 🤐 🤨 😐 😑 😶 😏 😒 🙄 😬 🤥 😔 😪 🤤 😴 😷 🤒 🤕 🤢 🤮 🥵 🥶 🥴 😵 🤯 🤠 🥳 😎 🤓 🧐 😕 😟 🙁 😮 😯 😲 😳 🥺 😦 😧 😨 😰 😥 😢 😭 😱 😖 😣 😞 😓 😩 😫 🥱 😤 😡 😠 🤬 😈 👿 💀 💩 🤡 👻 👽 🤖 🙈 🙉 🙊 💋 💌 💘 💝 💖 💗 💓 💞 💕 ❤️ 🧡 💛 💚 💙 💜 🖤 🤍 🤎 💔 💯 💢 💥 💫 💦 💨 🔥 ✨ ⭐ 🌟 🎉 🎊 🎁 🏆 🎮 🎧 🎵 🎶 👍 👎 👌 ✌️ 🤞 🤟 🤘 🤙 👈 👉 👆 👇 👏 🙌 🙏 💪 👀 🧠 🍕 🍔 🍟 🌮 🍿 🍩 🍪 🍫 ☕ 🍺 🐶 🐱 🐭 🐹 🐰 🦊 🐻 🐼 🐨 🐯 🦁 🐸 🐵 🐧 🦄 🌈 ☀️ 🌙 ⚡ ❄️ 💎'.split(' ');

let usersById = {};
let stopUsers = null;
let beatTimer = null;
let tickTimer = null;
let pendingImage = null;
let firstLoad = true;

const avatarOf = (uid) => (usersById[uid] && usersById[uid].avatar) || DEFAULT_AVATAR;
const nameOf = (uid, fallback) => {
    const u = usersById[uid];
    return (u && (u.displayName || u.username)) || fallback || 'unknown';
};
const isOnline = (u) => !!u.lastSeen && u.lastSeen.toMillis() > Date.now() - 150000;

async function enterChat() {
    const user = auth.currentUser;
    if (!user) return;

    const memberSnap = await db.collection('members').doc(user.uid).get();
    if (!memberSnap.exists) {
        await auth.signOut();
        throw new Error('This account never got in (wrong access key). Sign up again.');
    }

    let snap = await db.collection('users').doc(user.uid).get();
    if (!snap.exists) {                              // signup was interrupted, finish it
        await createProfile(user.uid, user.email.split('@')[0]);
        snap = await db.collection('users').doc(user.uid).get();
    }
    me = { uid: user.uid, ...snap.data() };

    $('me-name').textContent = me.displayName || me.username;
    $('me-id').textContent = '#' + me.userNumber;
    $('me-avatar').dataset.uid = me.uid;
    $('me-avatar').src = me.avatar || DEFAULT_AVATAR;
    $('pf-avatar').dataset.uid = me.uid;
    $('pf-avatar').src = me.avatar || DEFAULT_AVATAR;
    $('pf-username').textContent = '@' + me.username;

    $('auth-screen').hidden = true;
    $('chat-screen').hidden = false;

    listenUsers();
    listenMessages();
    startPresence();
}

// ----- members list + online status -----
function listenUsers() {
    if (stopUsers) stopUsers();
    stopUsers = db.collection('users').onSnapshot((snap) => {
        usersById = {};
        snap.forEach((d) => { usersById[d.id] = d.data({ serverTimestamps: 'estimate' }); });
        if (me) $('me-name').textContent = nameOf(me.uid, me.username);
        renderMembers();
        refreshNames();
        refreshAvatars();
    }, (err) => console.error('Users listener failed:', err));
}

function renderMembers() {
    if (!me) return;
    const people = Object.entries(usersById).map(([uid, u]) => ({
        ...u, uid, shown: u.displayName || u.username, online: uid === me.uid || isOnline(u),
    }));
    people.sort((a, b) => (b.online - a.online) || a.shown.localeCompare(b.shown));

    const box = $('members');
    box.innerHTML = '';
    people.forEach((u) => {
        const row = document.createElement('div');
        row.className = 'member';

        const img = document.createElement('img');
        img.className = 'avatar';
        img.dataset.uid = u.uid;
        img.alt = '';
        img.src = u.avatar || DEFAULT_AVATAR;

        const info = document.createElement('div');
        const name = document.createElement('div');
        name.className = 'm-name';
        name.textContent = u.shown;
        const status = document.createElement('div');
        status.className = 'm-status' + (u.online ? ' on' : '');
        status.textContent = u.online ? 'Online' : 'Offline';

        info.append(name, status);
        row.append(img, info);
        box.append(row);
    });
}

function refreshAvatars() {
    document.querySelectorAll('img.avatar[data-uid]').forEach((img) => {
        const src = avatarOf(img.dataset.uid);
        if (img.getAttribute('src') !== src) img.src = src;
    });
}

function refreshNames() {
    document.querySelectorAll('[data-name-uid]').forEach((el) => {
        const n = nameOf(el.dataset.nameUid, el.dataset.fallback);
        if (el.textContent !== n) el.textContent = n;
    });
}

function beat() {
    if (!me || document.visibilityState !== 'visible') return;
    db.collection('users').doc(me.uid)
        .update({ lastSeen: firebase.firestore.FieldValue.serverTimestamp() })
        .catch(() => {});
}
document.addEventListener('visibilitychange', beat);

function startPresence() {
    clearInterval(beatTimer);
    clearInterval(tickTimer);
    beat();
    beatTimer = setInterval(beat, 60000);       // "I'm here" once a minute
    tickTimer = setInterval(renderMembers, 30000); // refresh Online/Offline labels
}

// ----- messages -----
function listenMessages() {
    if (stopListening) stopListening();
    firstLoad = true;
    $('messages').innerHTML = '';
    stopListening = db.collection('messages')
        .orderBy('createdAt').limitToLast(100)
        .onSnapshot((snapshot) => {
            const list = $('messages');
            const atBottom = firstLoad || list.scrollHeight - list.scrollTop - list.clientHeight < 80;
            snapshot.docChanges().forEach((ch) => {
                if (ch.type === 'added') addMessage(ch.doc.data({ serverTimestamps: 'estimate' }), atBottom);
            });
            firstLoad = false;
            if (atBottom) list.scrollTop = list.scrollHeight;
        }, (err) => console.error('Messages listener failed:', err));
}

function addMessage(m, stick) {
    const row = document.createElement('div');
    row.className = 'message';

    const av = document.createElement('img');
    av.className = 'avatar';
    av.dataset.uid = m.uid;
    av.alt = '';
    av.src = avatarOf(m.uid);

    const col = document.createElement('div');
    col.className = 'msg-col';

    const head = document.createElement('div');
    head.className = 'msg-head';
    const name = document.createElement('span');
    name.className = 'msg-name';
    name.dataset.nameUid = m.uid;
    name.dataset.fallback = m.username;
    name.textContent = nameOf(m.uid, m.username);
    const time = document.createElement('span');
    time.className = 'msg-time';
    time.textContent = m.createdAt
        ? m.createdAt.toDate().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
        : '';
    head.append(name, time);
    col.append(head);

    if (m.text) {
        const body = document.createElement('div');
        body.className = 'msg-text';
        body.textContent = m.text;        // textContent = safe from HTML injection
        col.append(body);
    }

    if (m.image && /^data:image\/(png|jpeg);base64,/.test(m.image)) {
        const pic = document.createElement('img');
        pic.className = 'msg-img';
        pic.alt = 'image';
        pic.onclick = () => pic.classList.toggle('big');
        pic.onload = () => { if (stick) $('messages').scrollTop = $('messages').scrollHeight; };
        pic.src = m.image;
        col.append(pic);
    }

    row.append(av, col);
    $('messages').append(row);
}

// ----- images (stored as small compressed pictures in the database) -----
function loadImage(file) {
    return new Promise((resolve, reject) => {
        const url = URL.createObjectURL(file);
        const img = new Image();
        img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
        img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Could not read that image.')); };
        img.src = url;
    });
}

async function shrinkImage(file, maxSide, maxChars) {
    if (!/^image\/(png|jpeg)$/.test(file.type)) throw new Error('Only .png and .jpeg files are allowed.');
    const img = await loadImage(file);
    const tries = [
        [maxSide, file.type, 0.8],
        [maxSide, 'image/jpeg', 0.7],
        [Math.round(maxSide * 0.7), 'image/jpeg', 0.6],
        [Math.round(maxSide * 0.5), 'image/jpeg', 0.5],
    ];
    for (const [side, type, quality] of tries) {
        const scale = Math.min(1, side / Math.max(img.width, img.height));
        const c = document.createElement('canvas');
        c.width = Math.max(1, Math.round(img.width * scale));
        c.height = Math.max(1, Math.round(img.height * scale));
        const ctx = c.getContext('2d');
        if (type === 'image/jpeg') { ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height); }
        ctx.drawImage(img, 0, 0, c.width, c.height);
        const data = c.toDataURL(type, quality);
        if (data.length <= maxChars) return data;
    }
    throw new Error('That image is too big. Try a smaller one.');
}

function setPending(data) {
    pendingImage = data;
    $('pending-img').src = data;
    $('pending').hidden = false;
}
function clearPending() {
    pendingImage = null;
    $('pending').hidden = true;
    $('pending-img').removeAttribute('src');
}

// ----- emoji board + plus menu -----
const emojiPanel = $('emoji-panel');
EMOJIS.forEach((e) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = e;
    b.onclick = () => insertEmoji(e);
    emojiPanel.append(b);
});

function insertEmoji(e) {
    const input = $('text');
    const start = input.selectionStart ?? input.value.length;
    const end = input.selectionEnd ?? start;
    input.value = input.value.slice(0, start) + e + input.value.slice(end);
    input.setSelectionRange(start + e.length, start + e.length);
    input.focus();
}

$('emoji-btn').onclick = () => { $('plus-menu').hidden = true; emojiPanel.hidden = !emojiPanel.hidden; };
$('plus-btn').onclick = () => { emojiPanel.hidden = true; $('plus-menu').hidden = !$('plus-menu').hidden; };
document.addEventListener('click', (e) => {
    if (!e.target.closest('.emoji-wrap')) emojiPanel.hidden = true;
    if (!e.target.closest('.plus-wrap')) $('plus-menu').hidden = true;
});

$('add-image').onclick = () => { $('plus-menu').hidden = true; $('file').click(); };
$('file').onchange = async () => {
    const f = $('file').files[0];
    $('file').value = '';
    if (!f) return;
    try { setPending(await shrinkImage(f, 900, 800000)); }
    catch (err) { alert(err.message); }
};
$('pending-x').onclick = clearPending;

// ----- edit profile window -----
async function saveDisplayName() {
    if (!me) return;
    const val = $('pf-name').value.trim();
    const current = nameOf(me.uid, me.username);
    if (!val) { $('pf-name').value = current; return; }
    if (val === current) return;
    try {
        await db.collection('users').doc(me.uid).update({ displayName: val });
    } catch (err) {
        alert(err.code === 'permission-denied'
            ? 'Could not save your name. Make sure the new rules are published in Firebase.'
            : err.message);
        $('pf-name').value = current;
    }
}

function openProfile() {
    if (!me) return;
    $('pf-name').value = nameOf(me.uid, me.username);
    $('profile-modal').hidden = false;
    $('pf-name').focus();
}

async function closeProfile() {
    $('profile-modal').hidden = true;
    await saveDisplayName();
}

$('edit-profile').onclick = openProfile;
$('pf-close').onclick = closeProfile;
$('profile-modal').onclick = (e) => { if (e.target === $('profile-modal')) closeProfile(); };
document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !$('profile-modal').hidden) closeProfile();
});
$('pf-name').onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); $('pf-name').blur(); } };
$('pf-name').onchange = saveDisplayName;

// profile picture (saves as soon as you pick one)
$('pf-avatar-btn').onclick = () => $('avatar-file').click();
$('avatar-file').onchange = async () => {
    const f = $('avatar-file').files[0];
    $('avatar-file').value = '';
    if (!f) return;
    try {
        const data = await shrinkImage(f, 128, 50000);
        await db.collection('users').doc(me.uid).update({ avatar: data });
    } catch (err) {
        alert(err.code === 'permission-denied'
            ? 'Could not save the picture. Make sure the new rules are published in Firebase.'
            : err.message);
    }
};

// ----- sending -----
$('send-form').onsubmit = async (e) => {
    e.preventDefault();
    const text = $('text').value.trim();
    const image = pendingImage;
    if (!text && !image) return;
    $('text').value = '';
    clearPending();

    const msg = {
        uid: me.uid,
        username: me.username,
        text,
        createdAt: firebase.firestore.FieldValue.serverTimestamp(),
    };
    if (image) msg.image = image;

    try {
        await db.collection('messages').add(msg);
        const list = $('messages');
        list.scrollTop = list.scrollHeight;
    } catch (err) {
        $('text').value = text;                 // put it back so nothing is lost
        if (image) setPending(image);
        alert('Could not send: ' + err.message);
    }
};

// ----- logout (button is inside the edit profile window) -----
$('pf-logout').onclick = async () => {
    $('profile-modal').hidden = true;
    if (stopListening) stopListening();
    if (stopUsers) stopUsers();
    stopListening = null;
    stopUsers = null;
    clearInterval(beatTimer);
    clearInterval(tickTimer);
    await auth.signOut();
    me = null;
    usersById = {};
    clearPending();
    $('chat-screen').hidden = true;
    $('auth-screen').hidden = false;
    $('password').value = '';
};

// ---------- Auto-login if a session already exists ----------
const stopAuthWatch = auth.onAuthStateChanged((user) => {
    stopAuthWatch();                 // only look at the initial state
    if (user) enterChat().catch(() => {});
});