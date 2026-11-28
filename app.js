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
const serverTime = () => firebase.firestore.FieldValue.serverTimestamp();

const $ = (id) => document.getElementById(id);
let me = null;                 // { uid, username, userNumber, ... }

const lsGet = (k) => { try { return localStorage.getItem(k); } catch (_) { return null; } };
const lsSet = (k, v) => { try { localStorage.setItem(k, v); } catch (_) { /* ignore */ } };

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

    // Joining the app: the database rules only allow this if the key is correct.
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

// ---------- Chat: shared bits ----------
// Grey default profile picture (drawn in code, no file needed)
const DEFAULT_AVATAR = 'data:image/svg+xml,' + encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">' +
    '<defs><clipPath id="c"><circle cx="50" cy="50" r="50"/></clipPath></defs>' +
    '<circle cx="50" cy="50" r="50" fill="#b8b8b8"/>' +
    '<circle cx="50" cy="38" r="17" fill="#f4f4f4"/>' +
    '<ellipse cx="50" cy="94" rx="36" ry="32" fill="#f4f4f4" clip-path="url(#c)"/></svg>'
);

const EMOJIS = '😀 😃 😄 😁 😆 😅 😂 🤣 🥲 😊 😇 🙂 🙃 😉 😌 😍 🥰 😘 😗 😙 😚 😋 😛 😜 🤪 😝 🤑 🤗 🤭 🤫 🤔 🤐 🤨 😐 😑 😶 😏 😒 🙄 😬 🤥 😔 😪 🤤 😴 😷 🤒 🤕 🤢 🤮 🥵 🥶 🥴 😵 🤯 🤠 🥳 😎 🤓 🧐 😕 😟 🙁 😮 😯 😲 😳 🥺 😦 😧 😨 😰 😥 😢 😭 😱 😖 😣 😞 😓 😩 😫 🥱 😤 😡 😠 🤬 😈 👿 💀 💩 🤡 👻 👽 🤖 🙈 🙉 🙊 💋 💌 💘 💝 💖 💗 💓 💞 💕 ❤️ 🧡 💛 💚 💙 💜 🖤 🤍 🤎 💔 💯 💢 💥 💫 💦 💨 🔥 ✨ ⭐ 🌟 🎉 🎊 🎁 🏆 🎮 🎧 🎵 🎶 👍 👎 👌 ✌️ 🤞 🤟 🤘 🤙 👈 👉 👆 👇 👏 🙌 🙏 💪 👀 🧠 🍕 🍔 🍟 🌮 🍿 🍩 🍪 🍫 ☕ 🍺 🐶 🐱 🐭 🐹 🐰 🦊 🐻 🐼 🐨 🐯 🦁 🐸 🐵 🐧 🦄 🌈 ☀️ 🌙 ⚡ ❄️ 💎'.split(' ');

const QUICK_REACTIONS = ['👍', '👎', '❤️', '😂', '🤣', '😮', '😢', '😡', '🙏', '🔥', '🎉', '👀',
    '💯', '✅', '❌', '😍', '🤔', '😭', '🥳', '😎', '💀', '👏', '💜', '✨'];

const escXml = (s) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Coloured circle with a letter, used when a group has no icon
function letterIcon(name, seed) {
    let h = 0;
    for (const ch of String(seed)) h = (h * 31 + ch.charCodeAt(0)) % 360;
    const letter = escXml((Array.from(String(name).trim())[0] || '?').toUpperCase());
    return 'data:image/svg+xml,' + encodeURIComponent(
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">' +
        `<circle cx="50" cy="50" r="50" fill="hsl(${h},55%,42%)"/>` +
        `<text x="50" y="50" dy=".35em" text-anchor="middle" font-family="Arial,sans-serif" font-size="52" font-weight="700" fill="#fff">${letter}</text></svg>`
    );
}

let usersById = {};
let stopUsers = null;
let beatTimer = null;
let tickTimer = null;
let pendingImage = null;
let firstLoad = true;

// groups
let groups = {};               // gid -> { id, name, icon, ownerUid }
let groupUnsubs = {};          // gid -> stop listening
let indexIds = new Set();      // gids from my "groups I'm in" list
let indexReady = false;
let stopMyGroups = null;
let activeGid = null;
let stopMessages = null;
let stopMembers = null;
let membersOfActive = new Set();
let pendingSelect = null;
let reactTarget = null;

const avatarOf = (uid) => (usersById[uid] && usersById[uid].avatar) || DEFAULT_AVATAR;
const nameOf = (uid, fallback) => {
    const u = usersById[uid];
    return (u && (u.displayName || u.username)) || fallback || 'unknown';
};
const isOnline = (u) => !!u.lastSeen && u.lastSeen.toMillis() > Date.now() - 150000;
const groupIcon = (g) => g.icon || letterIcon(g.name, g.id);
const prettyCode = (gid) => gid.slice(0, 4) + '-' + gid.slice(4);
const sortedGroups = () => Object.values(groups).sort((a, b) => a.name.localeCompare(b.name));
const isOwner = () => !!(me && activeGid && groups[activeGid] && groups[activeGid].ownerUid === me.uid);
const groupRef = (gid) => db.collection('groups').doc(gid);
const messageRef = (mid) => groupRef(activeGid).collection('messages').doc(mid);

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

    // keep the profile username in step with the login name (after a username change)
    const handle = user.email.split('@')[0];
    if (snap.data().username !== handle) {
        try {
            await db.collection('users').doc(user.uid).update({ username: handle });
            snap = await db.collection('users').doc(user.uid).get();
        } catch (_) { /* leave it as it is */ }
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

    // cover the screen while we find out which groups you're in
    $('welcome-screen').classList.add('loading');
    $('welcome-screen').hidden = false;

    applySidebarState();
    listenUsers();
    listenMyGroups();
    startPresence();
}

// ---------- Profiles, members list, online status ----------
function listenUsers() {
    if (stopUsers) stopUsers();
    stopUsers = db.collection('users').onSnapshot((snap) => {
        usersById = {};
        snap.forEach((d) => { usersById[d.id] = d.data({ serverTimestamps: 'estimate' }); });
        if (me) {
            const mine = usersById[me.uid];
            if (mine && mine.username) {
                me.username = mine.username;
                $('pf-username').textContent = '@' + me.username;
                $('st-username').textContent = '@' + me.username;
            }
            $('me-name').textContent = nameOf(me.uid, me.username);
        }
        renderMembers();
        refreshNames();
        refreshAvatars();
    }, (err) => console.error('Users listener failed:', err));
}

// Shows only the people in the group you're looking at
function renderMembers() {
    if (!me) return;
    const ownerUid = activeGid && groups[activeGid] ? groups[activeGid].ownerUid : null;
    const people = Object.entries(usersById)
        .filter(([uid]) => membersOfActive.has(uid))
        .map(([uid, u]) => ({ ...u, uid, shown: u.displayName || u.username, online: uid === me.uid || isOnline(u) }));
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
        name.textContent = u.shown + (u.uid === ownerUid ? ' 👑' : '');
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
        .update({ lastSeen: serverTime() })
        .catch(() => {});
}
document.addEventListener('visibilitychange', beat);

function startPresence() {
    clearInterval(beatTimer);
    clearInterval(tickTimer);
    beat();
    beatTimer = setInterval(beat, 60000);          // "I'm here" once a minute
    tickTimer = setInterval(renderMembers, 30000); // refresh Online/Offline labels
}

// ---------- Groups ----------
function listenMyGroups() {
    if (stopMyGroups) stopMyGroups();
    indexReady = false;
    indexIds = new Set();
    stopMyGroups = db.collection('users').doc(me.uid).collection('groups')
        .onSnapshot((snap) => {
            snap.docChanges().forEach((ch) => {
                const gid = ch.doc.id;
                if (ch.type === 'added') { indexIds.add(gid); watchGroup(gid); }
                if (ch.type === 'removed') { indexIds.delete(gid); dropGroup(gid, true); }
            });
            indexReady = true;
            ensureActive();
        }, (err) => console.error('Group list failed:', err));
}

function watchGroup(gid) {
    if (groupUnsubs[gid]) return;
    groupUnsubs[gid] = groupRef(gid).onSnapshot((doc) => {
        if (!doc.exists) return;
        groups[gid] = { id: gid, ...doc.data() };
        renderGroups();
        if (gid === activeGid) { updateGroupUi(); renderMembers(); }
        if (pendingSelect === gid) { pendingSelect = null; selectGroup(gid); }
        ensureActive();
    }, () => {
        // Happens when you're removed from the group; the group list update handles the rest.
        delete groupUnsubs[gid];
    });
}

function dropGroup(gid, notify) {
    if (groupUnsubs[gid]) { groupUnsubs[gid](); delete groupUnsubs[gid]; }
    const g = groups[gid];
    delete groups[gid];
    if (activeGid === gid) { activeGid = null; stopGroupListeners(); }
    renderGroups();
    if (notify && g) alert(`You were removed from "${g.name}".`);
    ensureActive();
}

function ensureActive() {
    if (!indexReady) return;
    if (activeGid && groups[activeGid]) return;
    const list = sortedGroups();
    if (list.length) {
        const saved = lsGet('lastGroup');
        selectGroup((list.find((g) => g.id === saved) || list[0]).id);
    } else if (indexIds.size === 0) {
        // not in any group: show the Join / Create page
        activeGid = null;
        stopGroupListeners();
        $('group-view').hidden = true;
        $('welcome-screen').classList.remove('loading');
        $('welcome-screen').hidden = false;
        setSidebar(false);
    }
}

function selectGroup(gid) {
    if (!groups[gid]) return;
    if (gid === activeGid && stopMessages) { renderGroups(); return; }
    activeGid = gid;
    lsSet('lastGroup', gid);
    $('welcome-screen').hidden = true;
    $('group-view').hidden = false;
    $('notice').textContent = '';
    renderGroups();
    updateGroupUi();
    listenMessages(gid);
    listenGroupMembers(gid);
    if (window.innerWidth < 800) setSidebar(false);
}

function stopGroupListeners() {
    if (stopMessages) stopMessages();
    if (stopMembers) stopMembers();
    stopMessages = null;
    stopMembers = null;
    membersOfActive = new Set();
    $('messages').innerHTML = '';
    renderMembers();
}

// message box hint + "Manage Group" button (only for the person who made the group)
function updateGroupUi() {
    const g = groups[activeGid];
    $('text').placeholder = g ? 'Message ' + g.name : '';
    $('sb-manage').hidden = !isOwner();
}

function renderGroups() {
    const box = $('group-list');
    box.innerHTML = '';
    sortedGroups().forEach((g) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'group-item' + (g.id === activeGid ? ' active' : '');
        b.title = g.name;
        const img = document.createElement('img');
        img.alt = '';
        img.src = groupIcon(g);
        const label = document.createElement('span');
        label.textContent = g.name;
        b.append(img, label);
        b.onclick = () => selectGroup(g.id);
        box.append(b);
    });
    $('sb-manage').hidden = !isOwner();
}

function listenGroupMembers(gid) {
    if (stopMembers) stopMembers();
    membersOfActive = new Set();
    renderMembers();
    stopMembers = groupRef(gid).collection('members').onSnapshot((snap) => {
        membersOfActive = new Set(snap.docs.map((d) => d.id));
        renderMembers();
    }, (err) => console.error('Members listener failed:', err));
}

// 8-character invite code (also the group's ID)
function makeCode() {
    const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    const bytes = crypto.getRandomValues(new Uint8Array(8));
    return Array.from(bytes, (b) => alphabet[b % 32]).join('');
}

async function createGroup(name, icon) {
    const gid = makeCode();
    const g = groupRef(gid);
    const data = { name, ownerUid: me.uid, createdAt: serverTime() };
    if (icon) data.icon = icon;
    const batch = db.batch();
    batch.set(g, data);
    batch.set(g.collection('members').doc(me.uid), { joinedAt: serverTime() });
    batch.set(db.collection('users').doc(me.uid).collection('groups').doc(gid), { joinedAt: serverTime() });
    await batch.commit();
    return gid;
}

// ---------- Groups menu (slides out from the left) ----------
function setSidebar(open) {
    $('chat-screen').classList.toggle('sb-open', open);
    lsSet('sbOpen', open ? '1' : '0');
    if (!open) $('sb-menu').hidden = true;
}
function applySidebarState() {
    setSidebar(window.innerWidth >= 800 && lsGet('sbOpen') === '1');
}
$('sb-toggle').onclick = () => setSidebar(!$('chat-screen').classList.contains('sb-open'));
$('sb-plus').onclick = () => { $('sb-menu').hidden = !$('sb-menu').hidden; };
$('mk-group').onclick = () => { $('sb-menu').hidden = true; openGroupModal(); };
$('jn-group').onclick = () => { $('sb-menu').hidden = true; openJoinModal(); };
$('sb-manage').onclick = openManage;

// ---------- Welcome page buttons ----------
$('es-create').onclick = openGroupModal;
$('es-join').onclick = openJoinModal;
$('es-logout').onclick = doLogout;

// ---------- Create group window ----------
let gmIcon = null;      // icon picked in this window

function openGroupModal() {
    gmIcon = null;
    $('gm-msg').textContent = '';
    $('gm-name').value = '';
    $('gm-icon').src = letterIcon('?', 'new');
    $('group-modal').hidden = false;
    $('gm-name').focus();
}

$('gm-close').onclick = () => { $('group-modal').hidden = true; };
$('group-modal').onclick = (e) => { if (e.target === $('group-modal')) $('group-modal').hidden = true; };
$('gm-icon-btn').onclick = () => $('gm-icon-file').click();
$('gm-icon-file').onchange = async () => {
    const f = $('gm-icon-file').files[0];
    $('gm-icon-file').value = '';
    if (!f) return;
    try {
        gmIcon = await shrinkImage(f, 128, 50000);
        $('gm-icon').src = gmIcon;
    } catch (err) {
        $('gm-msg').textContent = err.message;
    }
};
$('gm-name').oninput = () => {
    if (!gmIcon) $('gm-icon').src = letterIcon($('gm-name').value || '?', 'new');
};
$('gm-name').onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); $('gm-save').click(); } };

$('gm-save').onclick = async () => {
    const name = $('gm-name').value.trim();
    if (!name) { $('gm-msg').textContent = 'Enter a group name.'; return; }
    $('gm-save').disabled = true;
    try {
        pendingSelect = await createGroup(name, gmIcon);
        $('group-modal').hidden = true;
    } catch (err) {
        $('gm-msg').textContent = err.code === 'permission-denied'
            ? 'Not allowed. Make sure the rules are published in Firebase.'
            : err.message;
    } finally {
        $('gm-save').disabled = false;
    }
};

// ---------- Join group window ----------
function openJoinModal() {
    $('jn-code').value = '';
    $('jn-msg').textContent = '';
    $('join-modal').hidden = false;
    $('jn-code').focus();
}
$('jn-close').onclick = () => { $('join-modal').hidden = true; };
$('join-modal').onclick = (e) => { if (e.target === $('join-modal')) $('join-modal').hidden = true; };
$('jn-code').oninput = () => { $('jn-code').value = $('jn-code').value.toUpperCase(); };
$('jn-code').onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); $('jn-save').click(); } };

$('jn-save').onclick = async () => {
    const msg = $('jn-msg');
    msg.textContent = '';
    const gid = $('jn-code').value.toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (gid.length !== 8) { msg.textContent = 'Invite codes have 8 letters/numbers, like ABCD-2345.'; return; }
    if (indexIds.has(gid)) { $('join-modal').hidden = true; selectGroup(gid); return; }
    $('jn-save').disabled = true;
    try {
        const batch = db.batch();
        batch.set(groupRef(gid).collection('members').doc(me.uid), { joinedAt: serverTime() });
        batch.set(db.collection('users').doc(me.uid).collection('groups').doc(gid), { joinedAt: serverTime() });
        await batch.commit();
        pendingSelect = gid;
        $('join-modal').hidden = true;
    } catch (err) {
        msg.textContent = err.code === 'permission-denied' ? "That code doesn't match any group." : err.message;
    } finally {
        $('jn-save').disabled = false;
    }
};

// ---------- Manage group window (owner only, styled like Edit Profile) ----------
async function saveGroupName() {
    const g = groups[activeGid];
    if (!g || !isOwner()) return;
    const val = $('mg-name').value.trim();
    if (!val) { $('mg-name').value = g.name; return; }
    if (val === g.name) return;
    try {
        await groupRef(activeGid).update({ name: val });
    } catch (err) {
        alert(err.code === 'permission-denied'
            ? 'Could not save the group name. Make sure the rules are published in Firebase.'
            : err.message);
        $('mg-name').value = g.name;
    }
}

function openManage() {
    const g = groups[activeGid];
    if (!g || !isOwner()) return;
    $('mg-name').value = g.name;
    $('mg-icon').src = groupIcon(g);
    $('mg-code').textContent = 'Code: ' + prettyCode(g.id);
    $('mg-copy').textContent = 'Copy Invite Code';
    $('manage-modal').hidden = false;
    $('mg-name').focus();
}

async function closeManage() {
    $('manage-modal').hidden = true;
    await saveGroupName();
}

$('mg-close').onclick = closeManage;
$('manage-modal').onclick = (e) => { if (e.target === $('manage-modal')) closeManage(); };
$('mg-name').onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); $('mg-name').blur(); } };
$('mg-name').onchange = saveGroupName;

// group icon (saves as soon as you pick one)
$('mg-icon-btn').onclick = () => $('mg-icon-file').click();
$('mg-icon-file').onchange = async () => {
    const f = $('mg-icon-file').files[0];
    $('mg-icon-file').value = '';
    if (!f || !isOwner()) return;
    try {
        const data = await shrinkImage(f, 128, 50000);
        await groupRef(activeGid).update({ icon: data });
        $('mg-icon').src = data;
    } catch (err) {
        alert(err.code === 'permission-denied'
            ? 'Could not save the icon. Make sure the rules are published in Firebase.'
            : err.message);
    }
};

$('mg-copy').onclick = async () => {
    const g = groups[activeGid];
    if (!g) return;
    try {
        await navigator.clipboard.writeText(prettyCode(g.id));
        $('mg-copy').textContent = 'Copied!';
        setTimeout(() => { $('mg-copy').textContent = 'Copy Invite Code'; }, 1500);
    } catch (_) { /* clipboard not available */ }
};

// ---------- Messages ----------
function listenMessages(gid) {
    if (stopMessages) stopMessages();
    firstLoad = true;
    $('messages').innerHTML = '';
    stopMessages = groupRef(gid).collection('messages')
        .orderBy('createdAt').limitToLast(100)
        .onSnapshot((snapshot) => {
            const list = $('messages');
            const atBottom = firstLoad || list.scrollHeight - list.scrollTop - list.clientHeight < 80;
            snapshot.docChanges().forEach((ch) => {
                const data = ch.doc.data({ serverTimestamps: 'estimate' });
                if (ch.type === 'added') addMessage(ch.doc.id, data, atBottom, ch.newIndex);
                else if (ch.type === 'modified') updateMessage(ch.doc.id, data);
                else removeMessage(ch.doc.id);
            });
            firstLoad = false;
            if (atBottom) list.scrollTop = list.scrollHeight;
        }, (err) => console.error('Messages listener failed:', err));
}

const findRow = (mid) => $('messages').querySelector(`[data-mid="${mid}"]`);

function addMessage(mid, m, stick, index) {
    const row = document.createElement('div');
    row.className = 'message';
    row.dataset.mid = mid;
    row._r = m.reactions || {};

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

    const reactions = document.createElement('div');
    reactions.className = 'reactions';
    col.append(reactions);

    // hover tools: add reaction (everyone), delete (group owner only)
    const tools = document.createElement('div');
    tools.className = 'msg-tools';
    const rb = document.createElement('button');
    rb.type = 'button';
    rb.className = 'react-btn';
    rb.title = 'Add reaction';
    rb.textContent = '☺';
    rb.onclick = () => openReactPanel(rb, mid);
    tools.append(rb);
    if (isOwner()) {
        const del = document.createElement('button');
        del.type = 'button';
        del.title = 'Delete message';
        del.textContent = '🗑';
        del.onclick = () => deleteMessage(mid);
        tools.append(del);
    }

    row.append(av, col, tools);
    renderReactions(row);

    // on touch screens there is no hover: tap a message to show its tools
    if (window.matchMedia('(hover: none)').matches) {
        row.onclick = (e) => {
            if (e.target.closest('button, .msg-img')) return;
            row.classList.toggle('tools');
        };
    }

    const list = $('messages');
    list.insertBefore(row, list.children[index] || null);
}

function updateMessage(mid, m) {
    const row = findRow(mid);
    if (!row) return;
    row._r = m.reactions || {};
    renderReactions(row);
}

function removeMessage(mid) {
    const row = findRow(mid);
    if (row) row.remove();
}

async function deleteMessage(mid) {
    if (!confirm('Delete this message for everyone?')) return;
    try {
        await messageRef(mid).delete();
    } catch (err) {
        alert('Could not delete: ' + err.message);
    }
}

// ---------- Reactions ----------
function renderReactions(row) {
    const box = row.querySelector('.reactions');
    box.innerHTML = '';
    const byEmoji = {};
    Object.entries(row._r || {}).forEach(([uid, list]) => {
        (list || []).forEach((e) => { (byEmoji[e] = byEmoji[e] || []).push(uid); });
    });
    Object.entries(byEmoji).forEach(([emoji, uids]) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'chip' + (uids.includes(me.uid) ? ' mine' : '');
        b.title = uids.map((u) => nameOf(u)).join(', ');
        b.textContent = emoji + ' ' + uids.length;
        b.onclick = () => toggleReaction(row.dataset.mid, emoji);
        box.append(b);
    });
}

function toggleReaction(mid, emoji) {
    const row = findRow(mid);
    const mine = (row && row._r && row._r[me.uid]) || [];
    const op = mine.includes(emoji)
        ? firebase.firestore.FieldValue.arrayRemove(emoji)
        : firebase.firestore.FieldValue.arrayUnion(emoji);
    messageRef(mid).update({ ['reactions.' + me.uid]: op })
        .catch((err) => console.error('Reaction failed:', err));
}

const reactPanel = $('react-panel');
QUICK_REACTIONS.forEach((e) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = e;
    b.onclick = () => {
        const mid = reactTarget;
        reactPanel.hidden = true;
        if (mid) toggleReaction(mid, e);
    };
    reactPanel.append(b);
});

function openReactPanel(btn, mid) {
    reactTarget = mid;
    reactPanel.hidden = false;
    const r = btn.getBoundingClientRect();
    const w = reactPanel.offsetWidth;
    const h = reactPanel.offsetHeight;
    const left = Math.min(Math.max(8, r.right - w), window.innerWidth - w - 8);
    let top = r.bottom + 6;
    if (top + h > window.innerHeight - 8) top = r.top - h - 6;
    reactPanel.style.left = left + 'px';
    reactPanel.style.top = Math.max(8, top) + 'px';
}
$('messages').addEventListener('scroll', () => { reactPanel.hidden = true; });

// ---------- Images (stored as small compressed pictures in the database) ----------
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

// ---------- Emoji board + plus menu ----------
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
    if (!e.target.closest('.sb-plus-wrap')) $('sb-menu').hidden = true;
    if (!e.target.closest('#react-panel') && !e.target.closest('.react-btn')) reactPanel.hidden = true;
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

// ---------- Edit profile window ----------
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
            ? 'Could not save your name. Make sure the rules are published in Firebase.'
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
            ? 'Could not save the picture. Make sure the rules are published in Firebase.'
            : err.message);
    }
};

// ---------- Settings window (change username / password) ----------
function setMsg(el, text, ok) {
    el.textContent = text || '';
    el.classList.toggle('ok', !!ok);
}

function closeEditors() {
    $('st-user-form').hidden = true;
    $('st-pass-form').hidden = true;
    ['st-new-user', 'st-user-pass', 'st-pass-cur', 'st-pass-new', 'st-pass-new2'].forEach((id) => { $(id).value = ''; });
    setMsg($('st-user-msg'), '');
    setMsg($('st-pass-msg'), '');
}

function openSettings() {
    if (!me) return;
    $('st-username').textContent = '@' + me.username;
    $('st-id').textContent = '#' + me.userNumber;
    closeEditors();
    $('settings-modal').hidden = false;
}

function closeSettings() {
    $('settings-modal').hidden = true;
    closeEditors();
}

$('settings-btn').onclick = openSettings;
$('st-close').onclick = closeSettings;
$('settings-modal').onclick = (e) => { if (e.target === $('settings-modal')) closeSettings(); };

$('st-edit-user').onclick = () => {
    const wasClosed = $('st-user-form').hidden;
    closeEditors();
    if (wasClosed) { $('st-user-form').hidden = false; $('st-new-user').focus(); }
};
$('st-edit-pass').onclick = () => {
    const wasClosed = $('st-pass-form').hidden;
    closeEditors();
    if (wasClosed) { $('st-pass-form').hidden = false; $('st-pass-cur').focus(); }
};
$('st-user-cancel').onclick = closeEditors;
$('st-pass-cancel').onclick = closeEditors;

// proves it's really you before changing anything sensitive
async function reauth(password) {
    const user = auth.currentUser;
    const cred = firebase.auth.EmailAuthProvider.credential(user.email, password);
    try {
        await user.reauthenticateWithCredential(cred);
    } catch (e) {
        if (['auth/wrong-password', 'auth/invalid-credential', 'auth/invalid-login-credentials'].includes(e.code)) {
            throw new Error('Current password is wrong.');
        }
        if (e.code === 'auth/too-many-requests') throw new Error('Too many attempts. Try again later.');
        throw e;
    }
    return user;
}

$('st-user-form').onsubmit = async (e) => {
    e.preventDefault();
    const msg = $('st-user-msg');
    setMsg(msg, '');
    const next = $('st-new-user').value.trim().toLowerCase();
    const pass = $('st-user-pass').value;

    if (!/^[a-z0-9_]{3,20}$/.test(next)) { setMsg(msg, 'Username: 3-20 characters, letters, numbers and _ only.'); return; }
    if (next === me.username) { setMsg(msg, 'That is already your username.'); return; }
    if (!pass) { setMsg(msg, 'Enter your current password.'); return; }

    $('st-user-save').disabled = true;
    try {
        const user = await reauth(pass);
        try {
            await user.updateEmail(toEmail(next));
        } catch (err) {
            if (err.code === 'auth/email-already-in-use') throw new Error('That username is taken.');
            if (err.code === 'auth/operation-not-allowed') {
                throw new Error('Firebase is blocking username changes. Turn off "Email enumeration protection" in Firebase (Authentication > Settings), then try again.');
            }
            throw err;
        }
        await user.getIdToken(true);                 // refresh so the database sees the new login name
        try {
            await db.collection('users').doc(me.uid).update({ username: next });
        } catch (err) {
            throw new Error('Your login name changed, but your profile did not update yet. Refresh the page to finish.');
        }
        me.username = next;
        $('st-username').textContent = '@' + next;
        $('pf-username').textContent = '@' + next;
        $('me-name').textContent = nameOf(me.uid, next);
        $('st-new-user').value = '';
        $('st-user-pass').value = '';
        setMsg(msg, 'Username changed. Log in with the new one next time.', true);
        setTimeout(() => { if (!$('st-user-form').hidden) closeEditors(); }, 2200);
    } catch (err) {
        setMsg(msg, err.message || 'Something went wrong.');
    } finally {
        $('st-user-save').disabled = false;
    }
};

$('st-pass-form').onsubmit = async (e) => {
    e.preventDefault();
    const msg = $('st-pass-msg');
    setMsg(msg, '');
    const cur = $('st-pass-cur').value;
    const n1 = $('st-pass-new').value;
    const n2 = $('st-pass-new2').value;

    if (!cur) { setMsg(msg, 'Enter your current password.'); return; }
    if (n1.length < 6) { setMsg(msg, 'New password must be at least 6 characters.'); return; }
    if (n1 !== n2) { setMsg(msg, "The new passwords don't match."); return; }
    if (n1 === cur) { setMsg(msg, 'The new password must be different.'); return; }

    $('st-pass-save').disabled = true;
    try {
        const user = await reauth(cur);
        try {
            await user.updatePassword(n1);
        } catch (err) {
            if (err.code === 'auth/weak-password') throw new Error('That password is too weak. Try a longer one.');
            throw err;
        }
        ['st-pass-cur', 'st-pass-new', 'st-pass-new2'].forEach((id) => { $(id).value = ''; });
        setMsg(msg, 'Password changed.', true);
        setTimeout(() => { if (!$('st-pass-form').hidden) closeEditors(); }, 2200);
    } catch (err) {
        setMsg(msg, err.message || 'Something went wrong.');
    } finally {
        $('st-pass-save').disabled = false;
    }
};

document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    reactPanel.hidden = true;
    if (!$('settings-modal').hidden) closeSettings();
    else if (!$('profile-modal').hidden) closeProfile();
    else if (!$('manage-modal').hidden) closeManage();
    else if (!$('group-modal').hidden) $('group-modal').hidden = true;
    else if (!$('join-modal').hidden) $('join-modal').hidden = true;
});

// ---------- Sending + commands ----------
let noticeTimer = null;
function notice(text) {
    $('notice').textContent = text;
    clearTimeout(noticeTimer);
    noticeTimer = setTimeout(() => { $('notice').textContent = ''; }, 6000);
}

async function runCommand(text) {
    const parts = text.slice(1).trim().split(/\s+/);
    const cmd = (parts.shift() || '').toLowerCase();

    if (cmd !== 'kick') {
        notice('Unknown command. Try: /kick user:name');
        return;
    }
    if (!isOwner()) { notice('Only the group owner can use /kick.'); return; }

    const m = parts.join(' ').match(/^(?:user:)?\s*@?([A-Za-z0-9_]{3,20})$/i);
    if (!m) { notice('Use it like this: /kick user:name'); return; }

    const username = m[1].toLowerCase();
    const found = Object.entries(usersById).find(([, u]) => u.username === username);
    if (!found) { notice(`I can't find a user called @${username}.`); return; }
    const target = found[0];
    if (target === me.uid) { notice("You can't kick yourself."); return; }
    if (!membersOfActive.has(target)) { notice(`@${username} isn't in this group.`); return; }

    try {
        const batch = db.batch();
        batch.delete(groupRef(activeGid).collection('members').doc(target));
        batch.delete(db.collection('users').doc(target).collection('groups').doc(activeGid));
        await batch.commit();
        notice(`Kicked @${username}.`);
    } catch (err) {
        notice('Could not kick: ' + (err.code === 'permission-denied'
            ? 'make sure the rules are published in Firebase.' : err.message));
    }
}

$('send-form').onsubmit = async (e) => {
    e.preventDefault();
    if (!activeGid) return;
    const text = $('text').value.trim();
    const image = pendingImage;
    if (!text && !image) return;

    if (text.startsWith('/') && !image) {
        $('text').value = '';
        await runCommand(text);
        return;
    }

    $('text').value = '';
    clearPending();

    const msg = {
        uid: me.uid,
        username: me.username,
        text,
        reactions: {},
        createdAt: serverTime(),
    };
    if (image) msg.image = image;

    try {
        await groupRef(activeGid).collection('messages').add(msg);
        const list = $('messages');
        list.scrollTop = list.scrollHeight;
    } catch (err) {
        $('text').value = text;                 // put it back so nothing is lost
        if (image) setPending(image);
        alert('Could not send: ' + err.message);
    }
};

// ---------- Logout (Edit Profile window, or the welcome page) ----------
async function doLogout() {
    $('profile-modal').hidden = true;
    $('settings-modal').hidden = true;
    $('manage-modal').hidden = true;
    $('group-modal').hidden = true;
    $('join-modal').hidden = true;
    closeEditors();
    if (stopMyGroups) stopMyGroups();
    Object.values(groupUnsubs).forEach((stop) => stop());
    if (stopMessages) stopMessages();
    if (stopMembers) stopMembers();
    if (stopUsers) stopUsers();
    stopMyGroups = stopMessages = stopMembers = stopUsers = null;
    groupUnsubs = {};
    clearInterval(beatTimer);
    clearInterval(tickTimer);
    await auth.signOut();
    me = null;
    usersById = {};
    groups = {};
    indexIds = new Set();
    indexReady = false;
    activeGid = null;
    membersOfActive = new Set();
    pendingSelect = null;
    clearPending();
    $('messages').innerHTML = '';
    $('members').innerHTML = '';
    $('group-list').innerHTML = '';
    $('group-view').hidden = true;
    $('welcome-screen').hidden = true;
    $('chat-screen').hidden = true;
    $('auth-screen').hidden = false;
    $('password').value = '';
}
$('pf-logout').onclick = doLogout;

// ---------- Auto-login if a session already exists ----------
const stopAuthWatch = auth.onAuthStateChanged((user) => {
    stopAuthWatch();                 // only look at the initial state
    if (user) enterChat().catch(() => {});
});