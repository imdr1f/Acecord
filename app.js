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
// No email is ever sent to it. (Keep this domain the same as in the Firestore rules.)
// Once someone links a real email (Settings), their login email becomes the real one and the
// "usernames" collection remembers which email belongs to which username.
const FAKE_DOMAIN = '@chatroom.app';
const toEmail = (u) => `${u.toLowerCase()}${FAKE_DOMAIN}`;
const hasRealEmail = (user) => !!user && !!user.email && !user.email.endsWith(FAKE_DOMAIN);
const usernameRef = (u) => db.collection('usernames').doc(u);
const maskEmail = (e) => {
    const [name, domain] = String(e).split('@');
    return (name ? name[0] : '') + '***@' + (domain || '');
};

// Sound played when someone @mentions you (keep acecordnotif.mp3 next to index.html)
const mentionSound = new Audio('acecordnotif.mp3');
mentionSound.preload = 'auto';

// ---------- Login / signup UI ----------
const keyWrap = $('key-wrap');

function showMsg(text, ok) {
    $('auth-msg').textContent = text;
    $('auth-msg').classList.toggle('ok', !!ok);
}

function readInputs() {
    return { username: $('username').value.trim().toLowerCase(), password: $('password').value };
}

function inputsOk({ username, password }) {
    if (!/^[a-z0-9_]{3,20}$/.test(username)) {
        showMsg('Username: 3-20 characters, Latin letters (A-Z), numbers and _ only.');
        return false;
    }
    if (!password) { showMsg('Enter a password.'); return false; }
    return true;
}

// thrown when the password was right but the account still needs its 2-step email check
class TwoFactorPending extends Error {}

async function run(action, fresh) {
    $('login-btn').disabled = true;
    $('signup-btn').disabled = true;
    try {
        await action();
        await enterChat(fresh);
        $('key').value = '';
        $('password').value = '';
        keyWrap.hidden = true;
    } catch (err) {
        if (err instanceof TwoFactorPending) return;     // the 2-step screen is showing instead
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
    run(() => logIn(v.username, v.password), true);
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

// Forgot password: sends a reset email to the email linked to the username you typed.
// The answer is always the same, so nobody can use this to find out which usernames exist.
$('forgot-btn').onclick = async () => {
    showMsg('');
    keyWrap.hidden = true;
    $('key').value = '';
    const username = $('username').value.trim().toLowerCase();
    if (!/^[a-z0-9_]{3,20}$/.test(username)) {
        showMsg('Type your username in the box above first, then click Forgot password.');
        return;
    }
    const generic = 'If that username has a linked email, a reset link is on its way. Check your inbox and spam folder.';
    $('forgot-btn').disabled = true;
    try {
        let email = null;
        try {
            const s = await usernameRef(username).get();
            if (s.exists) email = s.data().email;
        } catch (_) { /* rules not published yet: treated as "no linked email" */ }
        if (email && !email.endsWith(FAKE_DOMAIN)) await auth.sendPasswordResetEmail(email);
        showMsg(generic, true);
    } catch (err) {
        if (err.code === 'auth/user-not-found') showMsg(generic, true);
        else if (err.code === 'auth/too-many-requests') showMsg('Too many attempts. Try again later.');
        else showMsg(err.message || 'Something went wrong.');
    } finally {
        $('forgot-btn').disabled = false;
    }
};

// ---------- Accounts ----------
async function signUp(username, password, key) {
    // usernames are claimed in the "usernames" collection, so they stay unique even after
    // somebody links a real email (which frees up their made-up one)
    try {
        if ((await usernameRef(username).get()).exists) throw new Error('That username is taken.');
    } catch (e) {
        if (e.code !== 'permission-denied') throw e;      // rules not published yet: use the old check below
    }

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
    usernameRef(username).set({ uid: cred.user.uid, email: toEmail(username) }).catch(() => {});
}

// Works out which login emails to try for a username: the linked real email (if there is one),
// then the made-up one. Trying both means nobody gets locked out while a new email is still
// waiting to be verified.
async function loginEmails(username) {
    const list = [];
    try {
        const s = await usernameRef(username).get();
        if (s.exists && s.data().email) list.push(s.data().email);
    } catch (_) { /* rules not published yet: just use the old way */ }
    const plain = toEmail(username);
    if (!list.includes(plain)) list.push(plain);
    return list;
}

const BAD_LOGIN = ['auth/invalid-credential', 'auth/wrong-password', 'auth/user-not-found', 'auth/invalid-login-credentials'];

async function logIn(username, password) {
    lsSet('twofaOk', '');                    // a fresh password login always goes through 2-step again
    const emails = await loginEmails(username);
    let last = null;
    for (const email of emails) {
        try {
            await auth.signInWithEmailAndPassword(email, password);
            return;
        } catch (e) {
            last = e;
            if (!BAD_LOGIN.includes(e.code)) break;      // a different problem: no point trying the next email
        }
    }
    if (last && BAD_LOGIN.includes(last.code)) throw new Error('Wrong username or password.');
    if (last && last.code === 'auth/too-many-requests') throw new Error('Too many attempts. Try again later.');
    throw last;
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

// ---------- 2-step authentication (email sign-in link) ----------
// If 2-step is on, after the password is right we email a one-time sign-in link to the linked
// email. The account only opens once that link is clicked in this browser.
const twoFactorTrusted = (uid) => (lsGet('twofaOk') || '').split(':')[0] === uid;
const trustThisBrowser = (uid) => lsSet('twofaOk', uid + ':' + Date.now());

async function sendTwoFactorEmail(email) {
    await auth.sendSignInLinkToEmail(email, { url: location.origin + location.pathname, handleCodeInApp: true });
    lsSet('twofaEmail', email);
}

function twoFactorError(err) {
    if (err.code === 'auth/too-many-requests') return 'Too many emails. Try again later.';
    if (err.code === 'auth/operation-not-allowed') {
        return 'Email link sign-in is turned off in Firebase (Authentication > Sign-in method > Email/Password > Email link).';
    }
    if (err.code === 'auth/unauthorized-continue-uri') {
        return 'Add this website to Authentication > Settings > Authorized domains in Firebase.';
    }
    return err.message || 'Something went wrong.';
}

function setTf(text, ok) {
    $('tf-msg').textContent = text;
    $('tf-msg').classList.toggle('ok', !!ok);
}

function showTwoFactor(email, sendNow) {
    $('auth-form').hidden = true;
    $('tf-card').hidden = false;
    $('password').value = '';
    $('tf-text').textContent = 'Open the sign-in link we email to ' + maskEmail(email) + ' in this browser to finish logging in.';
    $('tf-send').disabled = false;
    if (sendNow) sendTwoFactorNow();
    else setTf('Press Resend Email to get a new sign-in link.');
}

async function sendTwoFactorNow() {
    const user = auth.currentUser;
    if (!user) return;
    $('tf-send').disabled = true;
    setTf('Sending…');
    try {
        await sendTwoFactorEmail(user.email);
        setTf('Email sent. Open the link in this browser.', true);
        setTimeout(() => { $('tf-send').disabled = false; }, 30000);     // small wait before resending
    } catch (err) {
        $('tf-send').disabled = false;
        setTf(twoFactorError(err));
    }
}

function resetAuthScreen() {
    $('tf-card').hidden = true;
    $('auth-form').hidden = false;
    $('password').value = '';
    showMsg('');
}

$('tf-send').onclick = sendTwoFactorNow;
$('tf-cancel').onclick = async () => {
    await auth.signOut().catch(() => {});
    resetAuthScreen();
};

// The tab where the link gets opened tells the waiting tab (same browser) that it can go in.
window.addEventListener('storage', (e) => {
    if (e.key !== 'twofaOk' || !e.newValue || $('tf-card').hidden) return;
    const user = auth.currentUser;
    if (user && twoFactorTrusted(user.uid)) enterChat().catch(() => {});
});

// This page was opened from the emailed link
async function finishEmailLinkSignIn() {
    const clean = () => { try { history.replaceState(null, '', location.pathname); } catch (_) { /* ignore */ } };
    let email = lsGet('twofaEmail');
    if (!email) email = (prompt('Type your email address to finish signing in:') || '').trim();
    if (!email) { clean(); return; }
    try {
        const cred = await auth.signInWithEmailLink(email, location.href);
        trustThisBrowser(cred.user.uid);
        clean();
        await enterChat();
    } catch (err) {
        clean();
        $('auth-screen').hidden = false;
        showMsg(err instanceof TwoFactorPending ? '' : 'That sign-in link is invalid or has expired. Log in again.');
    }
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
let notifUnsubs = {};          // gid -> stop listening for @mentions
const quietDrop = new Set();   // groups we deleted ourselves (no "you were removed" alert)
const migrating = new Set();   // old groups that are being given an invite code

// Friends (direct messages)
let dms = {};                  // dm id -> { id, users, other }   (other = your friend's uid)
let stopDms = null;
let dmsReady = false;          // true once the friends list has loaded
let dmNotifUnsubs = {};        // dm id -> stop listening for new messages
let friendsMode = false;       // true while the Friends page is open
let pendingDm = null;          // friend to open as soon as it shows up in the list
const unreadDms = new Set();   // friends who wrote while you weren't looking at the chat
const myAdds = new Set();      // friends this tab added (no "added you" pop-up for those)
const quietDm = new Set();     // friends we removed ourselves (no "removed you" pop-up)

// Profile effects (the picture files sit next to index.html)
const EFFECTS = {
    blackhole: { name: 'Blackhole Profile Effect', gif: 'pf-effect_1.gif', thumb: 'pf-effect_1-thumb.png' },
    galaxy:    { name: 'Galaxy Profile Effect',    gif: 'pf-effect_2.gif', thumb: 'pf-effect_2-thumb.png' },
};
let viewingUid = null;         // whose profile pop-up is open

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
// Direct messages ("Friends") are stored in dms/{id}. Wherever the app uses a group id for a
// conversation it can use "dm_" + id instead, so messages, files, typing, reactions and so on
// work the same way in both. (Real group ids are 8 capital letters/numbers, so they never clash.)
const DM_PREFIX = 'dm_';
const isDmKey = (key) => typeof key === 'string' && key.startsWith(DM_PREFIX);
const dmRef = (did) => db.collection('dms').doc(did);
const dmIdFor = (a, b) => [a, b].sort().join('_');
const groupRef = (gid) => (isDmKey(gid) ? dmRef(gid.slice(DM_PREFIX.length)) : db.collection('groups').doc(gid));
const inviteRef = (code) => db.collection('invites').doc(code);
const messageRef = (mid) => groupRef(activeGid).collection('messages').doc(mid);

async function enterChat(fresh) {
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

    // keep the profile username in step with the login name (after a username change).
    // Only for accounts that still log in with the made-up email: once a real email is linked,
    // the profile is the one that knows the username.
    if (!hasRealEmail(user)) {
        const handle = user.email.split('@')[0];
        if (snap.data().username !== handle) {
            try {
                await db.collection('users').doc(user.uid).update({ username: handle });
                snap = await db.collection('users').doc(user.uid).get();
            } catch (_) { /* leave it as it is */ }
        }
    }

    // 2-step authentication: the emailed link has to be opened in this browser first
    if (snap.data().twoFactor && hasRealEmail(user) && !twoFactorTrusted(user.uid)) {
        showTwoFactor(user.email, !!fresh);
        throw new TwoFactorPending();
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
    listenDms();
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
        renderFriends();
        if (isDmKey(activeGid)) updateGroupUi();
        refreshNames();
        refreshAvatars();
        if (!$('user-modal').hidden) renderUserProfile();
        if (!$('profile-modal').hidden) refreshProfileExtras();
        if (!$('settings-modal').hidden) renderEmailRows();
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
        row.title = 'View profile';
        row.onclick = () => openUserProfile(u.uid);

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
        if (img.id === 'pf-avatar' && pf.avatar) return;      // unsaved picture being previewed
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
    tickTimer = setInterval(() => { renderMembers(); renderFriends(); }, 30000); // refresh Online/Offline labels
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
    watchMentions(gid);
    groupUnsubs[gid] = groupRef(gid).onSnapshot((doc) => {
        if (!doc.exists) return;
        groups[gid] = { id: gid, ...doc.data() };
        renderGroups();
        if (gid === activeGid) { updateGroupUi(); renderMembers(); }
        updateInviteUi();
        ensureInviteCode(groups[gid]);
        if (pendingSelect === gid) { pendingSelect = null; selectGroup(gid); }
        ensureActive();
    }, () => {
        // Happens when you're removed from the group; the group list update handles the rest.
        delete groupUnsubs[gid];
    });
}

function dropGroup(gid, notify) {
    if (groupUnsubs[gid]) { groupUnsubs[gid](); delete groupUnsubs[gid]; }
    if (notifUnsubs[gid]) { notifUnsubs[gid](); delete notifUnsubs[gid]; }
    const g = groups[gid];
    const quiet = quietDrop.delete(gid);
    delete groups[gid];
    if (activeGid === gid) { activeGid = null; stopGroupListeners(); }
    renderGroups();
    if (notify && g && !quiet) alert(`"${g.name}" was deleted, or you were removed from it.`);
    ensureActive();
}

function ensureActive() {
    if (!indexReady) return;
    if (friendsMode) return;                 // the Friends page is open on purpose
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
    leaveFriends();
    activeGid = gid;
    clearReply();
    closeMentionMenu();
    lsSet('lastGroup', gid);
    $('welcome-screen').hidden = true;
    $('group-view').hidden = false;
    $('notice').textContent = '';
    renderGroups();
    updateGroupUi();
    listenMessages(gid);
    listenGroupMembers(gid);
    clearTyping();
    listenTyping(gid);
    if (window.innerWidth < 800) setSidebar(false);
}

function stopGroupListeners() {
    if (stopMessages) stopMessages();
    if (stopMembers) stopMembers();
    stopMessages = null;
    stopMembers = null;
    clearTyping();
    stopTypingListener();
    membersOfActive = new Set();
    $('messages').innerHTML = '';
    renderMembers();
}

// message box hint + "Manage Group" button (only for the person who made the group)
function updateGroupUi() {
    const g = groups[activeGid];
    const dm = isDmKey(activeGid) ? dms[activeGid.slice(DM_PREFIX.length)] : null;
    $('text').placeholder = dm ? 'Message ' + nameOf(dm.other) : (g ? 'Message ' + g.name : '');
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

// 8-character random code (used for group IDs and invite codes)
function makeCode() {
    const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    const bytes = crypto.getRandomValues(new Uint8Array(8));
    return Array.from(bytes, (b) => alphabet[b % 32]).join('');
}

// The group's ID never changes. The invite code is separate: it is replaced by a new one
// every time somebody joins with it (see the Join group window below).
async function createGroup(name, icon) {
    const gid = makeCode();
    const code = makeCode();
    const g = groupRef(gid);
    const data = { name, code, ownerUid: me.uid, createdAt: serverTime() };
    if (icon) data.icon = icon;
    const batch = db.batch();
    batch.set(g, data);
    batch.set(inviteRef(code), { gid });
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

// ---------- Friends (direct messages) ----------
// A friend conversation is one document in "dms" (its id is the two user IDs joined with "_"),
// with its own messages / chunks / typing sub-collections. Adding a friend makes that document,
// so the person shows up in both of your Friends lists straight away.
const sortedDms = () => Object.values(dms).sort((a, b) => nameOf(a.other).localeCompare(nameOf(b.other)));

function listenDms() {
    if (stopDms) stopDms();
    dmsReady = false;
    dms = {};
    stopDms = db.collection('dms').where('users', 'array-contains', me.uid)
        .onSnapshot((snap) => {
            if (!me) return;
            snap.docChanges().forEach((ch) => {
                const did = ch.doc.id;
                if (ch.type === 'removed') { dropDm(did); return; }
                const users = ch.doc.data().users || [];
                dms[did] = { id: did, users, other: users.find((u) => u !== me.uid) };
                if (ch.type === 'added') {
                    watchDmMessages(did);
                    if (dmsReady && !myAdds.has(did)) {
                        showToast(nameOf(dms[did].other) + ' added you as a friend.', () => selectDm(did));
                    }
                }
            });
            dmsReady = true;
            renderFriends();
            if (pendingDm && dms[pendingDm]) {
                const did = pendingDm;
                pendingDm = null;
                selectDm(did);
            } else if (friendsMode && !activeGid && sortedDms().length) {
                selectDm(pickFriend());
            }
        }, (err) => console.error('Friends list failed:', err));
}

// the conversation to open first: the one you had open last time, otherwise the first in the list
function pickFriend() {
    const saved = lsGet('lastDm');
    if (saved && dms[saved]) return saved;
    const first = sortedDms()[0];
    return first ? first.id : null;
}

function dropDm(did) {
    const dm = dms[did];
    if (dmNotifUnsubs[did]) { dmNotifUnsubs[did](); delete dmNotifUnsubs[did]; }
    delete dms[did];
    unreadDms.delete(did);
    const quiet = quietDm.delete(did);
    if (activeGid === DM_PREFIX + did) { activeGid = null; stopGroupListeners(); }
    if (dm && !quiet) showToast(nameOf(dm.other) + ' removed you from their friends.');
    renderFriends();
    if (friendsMode && !activeGid) {
        const next = pickFriend();
        if (next) selectDm(next); else showFriendsEmpty();
    }
}

// opens the Friends page (the pane with your friends on the left)
function showFriendsUi() {
    if (!friendsMode) {
        // the friends list is at the left edge, so the groups menu must not stay open on top of it
        $('chat-screen').classList.remove('sb-open');
        $('sb-menu').hidden = true;
    }
    friendsMode = true;
    $('chat-panel').classList.add('friends');
    $('friends-pane').hidden = false;
    $('sb-friends').classList.add('active');
    $('welcome-screen').hidden = true;
}

// back to the normal group page
function leaveFriends() {
    if (!friendsMode) return;
    friendsMode = false;
    $('chat-panel').classList.remove('friends');
    $('friends-pane').hidden = true;
    $('friends-empty').hidden = true;
    $('sb-friends').classList.remove('active');
}

function showFriendsEmpty() {
    showFriendsUi();
    activeGid = null;
    stopGroupListeners();
    $('group-view').hidden = true;
    $('friends-empty').hidden = false;
    renderGroups();
    renderFriends();
}

function openFriends() {
    if (!me) return;
    const target = pickFriend();
    if (target) selectDm(target); else showFriendsEmpty();
    if (window.innerWidth < 800) setSidebar(false);
}

function selectDm(did) {
    const dm = dms[did];
    if (!dm || !me) return;
    const key = DM_PREFIX + did;
    showFriendsUi();
    unreadDms.delete(did);
    if (key === activeGid && stopMessages) { renderFriends(); return; }
    activeGid = key;
    lsSet('lastDm', did);
    clearReply();
    closeMentionMenu();
    $('notice').textContent = '';
    $('friends-empty').hidden = true;
    $('group-view').hidden = false;
    renderGroups();                 // no group is highlighted while the Friends page is open
    renderFriends();
    updateGroupUi();
    listenMessages(key);
    // a friend conversation has just the two of you in it
    if (stopMembers) { stopMembers(); stopMembers = null; }
    membersOfActive = new Set([me.uid, dm.other]);
    renderMembers();
    clearTyping();
    listenTyping(key);
    if (window.innerWidth < 800) setSidebar(false);
}

function renderFriends() {
    if (!me) return;
    const box = $('friends-list');
    box.innerHTML = '';
    sortedDms().forEach((dm) => {
        const u = usersById[dm.other] || {};
        const online = !!u.lastSeen && isOnline(u);

        const row = document.createElement('div');
        row.className = 'friend-item'
            + (activeGid === DM_PREFIX + dm.id ? ' active' : '')
            + (unreadDms.has(dm.id) ? ' unread' : '');
        row.title = 'Message ' + nameOf(dm.other);
        row.onclick = () => selectDm(dm.id);

        const img = document.createElement('img');
        img.className = 'avatar';
        img.dataset.uid = dm.other;
        img.alt = '';
        img.src = avatarOf(dm.other);

        const info = document.createElement('div');
        info.className = 'friend-info';
        const name = document.createElement('div');
        name.className = 'm-name';
        name.dataset.nameUid = dm.other;
        name.textContent = nameOf(dm.other);
        const status = document.createElement('div');
        status.className = 'm-status' + (online ? ' on' : '');
        status.textContent = online ? 'Online' : 'Offline';
        info.append(name, status);

        const dot = document.createElement('i');
        dot.className = 'unread-dot';

        const x = document.createElement('button');
        x.type = 'button';
        x.className = 'friend-x';
        x.title = 'Remove friend';
        x.textContent = '×';
        x.onclick = (e) => { e.stopPropagation(); removeFriend(dm.id); };

        row.append(img, info, dot, x);
        box.append(row);
    });
    $('sb-friends-dot').hidden = unreadDms.size === 0;
}

// Every friend conversation is watched for new messages, so you get the pop-up + sound
// (this works while the site is open in a tab, like @mentions in groups)
function watchDmMessages(did) {
    if (dmNotifUnsubs[did]) return;
    let ready = false;
    dmNotifUnsubs[did] = dmRef(did).collection('messages')
        .orderBy('createdAt').limitToLast(1)
        .onSnapshot((snap) => {
            if (!ready) { ready = true; return; }          // first result = old message, ignore
            snap.docChanges().forEach((ch) => {
                if (ch.type !== 'added') return;
                const m = ch.doc.data({ serverTimestamps: 'estimate' });
                if (!m.createdAt || Date.now() - m.createdAt.toMillis() > 60000) return;
                if (!me || m.uid === me.uid) return;
                notifyDm(did, m);
            });
        }, () => { delete dmNotifUnsubs[did]; });
}

function notifyDm(did, m) {
    const key = DM_PREFIX + did;
    const looking = friendsMode && activeGid === key && document.visibilityState === 'visible';
    if (looking) return;
    if (activeGid !== key) { unreadDms.add(did); renderFriends(); }
    playMentionSound();
    const title = nameOf(m.uid, m.username) + ' sent you a message';
    if (document.visibilityState !== 'visible' && 'Notification' in window && Notification.permission === 'granted') {
        try {
            const n = new Notification(title, { body: (m.text || (m.file ? '[file]' : '[image]')).slice(0, 140), tag: 'acecord-' + key });
            n.onclick = () => { window.focus(); selectDm(did); n.close(); };
        } catch (_) { /* some phones don't allow this */ }
    } else {
        showToast(title, () => selectDm(did));
    }
}

// Removing a friend deletes the whole conversation for both of you.
// Every step can safely be repeated if something fails half-way.
async function removeFriend(did) {
    const dm = dms[did];
    if (!dm) return;
    if (!confirm(`Remove ${nameOf(dm.other)} from your friends? This also deletes your conversation, for both of you.`)) return;
    quietDm.add(did);
    const ref = dmRef(did);
    try {
        for (;;) {
            const snap = await ref.collection('messages').limit(20).get();
            if (snap.empty) break;
            await Promise.all(snap.docs.map((d) => d.ref.delete()));
        }
        for (;;) {
            const snap = await ref.collection('chunks').limit(5).get();
            if (snap.empty) break;
            await Promise.all(snap.docs.map((d) => d.ref.delete()));
        }
        await ref.delete();
    } catch (err) {
        quietDm.delete(did);
        alert(err.code === 'permission-denied'
            ? 'Could not remove. Make sure the new rules are published in Firebase.'
            : 'Could not finish removing: ' + err.message + ' (you can press the x again)');
    }
}

// ---------- Add friend window ----------
function openFriendModal() {
    $('fr-name').value = '';
    $('fr-msg').textContent = '';
    $('fr-msg').classList.remove('ok');
    $('friend-modal').hidden = false;
    $('fr-name').focus();
}
$('sb-friends').onclick = openFriends;
$('add-friend-btn').onclick = openFriendModal;
$('fr-close').onclick = () => { $('friend-modal').hidden = true; };
$('friend-modal').onclick = (e) => { if (e.target === $('friend-modal')) $('friend-modal').hidden = true; };
$('fr-name').onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); $('fr-save').click(); } };

$('fr-save').onclick = async () => {
    const msg = $('fr-msg');
    msg.classList.remove('ok');
    msg.textContent = '';
    const name = $('fr-name').value.trim().replace(/^@/, '').toLowerCase();
    if (!/^[a-z0-9_]{3,20}$/.test(name)) { msg.textContent = 'Usernames are 3-20 characters: letters, numbers and _ only.'; return; }
    if (name === me.username) { msg.textContent = "You can't add yourself."; return; }

    // everybody's profile is already loaded, so the username is looked up right here
    const found = Object.entries(usersById).find(([, u]) => u.username === name);
    if (!found) { msg.textContent = `There is no user called @${name}.`; return; }
    const uid = found[0];
    const did = dmIdFor(me.uid, uid);
    if (dms[did]) { $('friend-modal').hidden = true; selectDm(did); return; }     // already friends

    $('fr-save').disabled = true;
    myAdds.add(did);
    pendingDm = did;                    // open the conversation as soon as it appears in the list
    try {
        await dmRef(did).set({ users: [me.uid, uid].sort(), createdAt: serverTime() });
        $('friend-modal').hidden = true;
        if (dms[did]) { pendingDm = null; selectDm(did); }
    } catch (err) {
        myAdds.delete(did);
        pendingDm = null;
        msg.textContent = err.code === 'permission-denied'
            ? 'Not allowed. Make sure the new rules are published in Firebase.'
            : err.message;
    } finally {
        $('fr-save').disabled = false;
    }
};

// ---------- Welcome page buttons ----------
$('es-create').onclick = openGroupModal;
$('es-join').onclick = openJoinModal;
$('es-friends').onclick = openFriends;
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
        const data = await cropImage(f, 50000);
        if (!data) return;
        gmIcon = data;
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
    const code = $('jn-code').value.toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (code.length !== 8) { msg.textContent = 'Invite codes have 8 letters/numbers, like ABCD-2345.'; return; }
    $('jn-save').disabled = true;
    try {
        const invite = await inviteRef(code).get();
        if (!invite.exists) {
            msg.textContent = "That code doesn't match any group. Codes change every time someone joins, so ask for a fresh one.";
            return;
        }
        const gid = invite.data().gid;
        if (indexIds.has(gid)) { $('join-modal').hidden = true; selectGroup(gid); return; }

        // join + swap the code for a brand new one, all in one step
        const newCode = makeCode();
        const batch = db.batch();
        batch.set(groupRef(gid).collection('members').doc(me.uid), { joinedAt: serverTime(), code });
        batch.set(db.collection('users').doc(me.uid).collection('groups').doc(gid), { joinedAt: serverTime() });
        batch.update(groupRef(gid), { code: newCode });
        batch.delete(inviteRef(code));
        batch.set(inviteRef(newCode), { gid });
        await batch.commit();
        lsSet('lastGroup', gid);            // open this group after the refresh
        msg.textContent = 'Joined! Refreshing…';
        location.reload();
    } catch (err) {
        msg.textContent = err.code === 'permission-denied'
            ? "That code doesn't work (it may have just been used). Ask for a fresh one."
            : err.message;
    } finally {
        $('jn-save').disabled = false;
    }
};

// Groups made before invite codes existed get one the next time their owner opens the site.
async function ensureInviteCode(g) {
    if (!me || !g || g.code || g.ownerUid !== me.uid || migrating.has(g.id)) return;
    migrating.add(g.id);
    const code = makeCode();
    try {
        const batch = db.batch();
        batch.set(inviteRef(code), { gid: g.id });
        batch.update(groupRef(g.id), { code });
        await batch.commit();
    } catch (err) {
        console.error('Could not create an invite code:', err);
        migrating.delete(g.id);
    }
}

// keeps the code shown in the Manage Group window up to date
function updateInviteUi() {
    const g = groups[activeGid];
    if (!g || $('manage-modal').hidden) return;
    $('mg-code').textContent = g.code ? 'Code: ' + prettyCode(g.code) : 'Making a code…';
}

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
    $('mg-copy').textContent = 'Copy Invite Code';
    resetDelete();
    $('manage-modal').hidden = false;
    updateInviteUi();
    $('mg-name').focus();
}

async function closeManage() {
    if (deleting) return;
    $('manage-modal').hidden = true;
    resetDelete();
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
        const data = await cropImage(f, 50000);
        if (!data) return;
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
    if (!g || !g.code) return;
    try {
        await navigator.clipboard.writeText(prettyCode(g.code));
        $('mg-copy').textContent = 'Copied!';
        setTimeout(() => { $('mg-copy').textContent = 'Copy Invite Code'; }, 1500);
    } catch (_) { /* clipboard not available */ }
};

// ---------- Delete group (owner only: press Delete Group, then type the group's name) ----------
let deleting = false;

function resetDelete() {
    $('mg-del-box').hidden = true;
    $('mg-delete').hidden = false;
    $('mg-del-name').value = '';
    $('mg-del-confirm').disabled = true;
    $('mg-del-msg').textContent = '';
}

$('mg-delete').onclick = () => {
    const g = groups[activeGid];
    if (!g || !isOwner()) return;
    $('mg-delete').hidden = true;
    $('mg-del-box').hidden = false;
    $('mg-del-text').textContent = `This permanently deletes "${g.name}", all of its messages, and removes everyone from it. Type the group name to confirm.`;
    $('mg-del-name').value = '';
    $('mg-del-confirm').disabled = true;
    $('mg-del-name').focus();
};
$('mg-del-cancel').onclick = () => { if (!deleting) resetDelete(); };
$('mg-del-name').oninput = () => {
    const g = groups[activeGid];
    $('mg-del-confirm').disabled = deleting || !g || $('mg-del-name').value.trim() !== g.name;
};
$('mg-del-name').onkeydown = (e) => {
    if (e.key === 'Enter') { e.preventDefault(); if (!$('mg-del-confirm').disabled) $('mg-del-confirm').click(); }
};

// Firestore doesn't delete a group's sub-collections for you, so we clear them out step by step.
// Every step can safely be repeated if something fails half-way.
async function deleteGroup(gid, code) {
    const g = groupRef(gid);

    // 1. every message
    for (;;) {
        const snap = await g.collection('messages').limit(20).get();
        if (snap.empty) break;
        await Promise.all(snap.docs.map((d) => d.ref.delete()));
    }

    // 1b. pieces of uploaded files
    for (;;) {
        const snap = await g.collection('chunks').limit(5).get();
        if (snap.empty) break;
        await Promise.all(snap.docs.map((d) => d.ref.delete()));
    }

    // 2. everybody else: their membership + the group in their own list
    const members = await g.collection('members').get();
    const others = members.docs.map((d) => d.id).filter((uid) => uid !== me.uid);
    for (let i = 0; i < others.length; i += 10) {
        await Promise.all(others.slice(i, i + 10).flatMap((uid) => [
            g.collection('members').doc(uid).delete(),
            db.collection('users').doc(uid).collection('groups').doc(gid).delete(),
        ]));
    }

    // 3. last of all: you, the invite code, and the group itself
    const batch = db.batch();
    batch.delete(g.collection('members').doc(me.uid));
    batch.delete(db.collection('users').doc(me.uid).collection('groups').doc(gid));
    if (code) batch.delete(inviteRef(code));
    batch.delete(g);
    await batch.commit();
}

$('mg-del-confirm').onclick = async () => {
    const gid = activeGid;
    const g = groups[gid];
    if (!g || !isOwner() || deleting) return;
    if ($('mg-del-name').value.trim() !== g.name) return;

    deleting = true;
    quietDrop.add(gid);
    $('mg-del-confirm').disabled = true;
    $('mg-del-cancel').disabled = true;
    $('mg-del-name').disabled = true;
    $('mg-del-msg').textContent = 'Deleting…';
    try {
        await deleteGroup(gid, g.code);
        $('manage-modal').hidden = true;
        resetDelete();
    } catch (err) {
        quietDrop.delete(gid);
        $('mg-del-msg').textContent = err.code === 'permission-denied'
            ? 'Not allowed. Make sure the new rules are published in Firebase, then try again.'
            : 'Could not finish deleting: ' + err.message + ' (you can press Delete again)';
    } finally {
        deleting = false;
        $('mg-del-cancel').disabled = false;
        $('mg-del-name').disabled = false;
        $('mg-del-name').oninput();
    }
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

function toolIcon(src) {
    const i = document.createElement('img');
    i.src = src;
    i.alt = '';
    i.className = 'tool-icon';
    i.draggable = false;
    return i;
}

const isKnownUsername = (name) => {
    const n = String(name).toLowerCase();
    return Object.values(usersById).some((u) => u.username === n);
};

// Shows message text, with @username pieces highlighted (only real usernames)
function renderText(el, text) {
    // finds web links (http/https only) and @username pieces
    const re = /https?:\/\/[^\s<>"]+|@[A-Za-z0-9_]{3,20}(?![A-Za-z0-9_])/gi;
    let last = 0;
    let m;
    while ((m = re.exec(text))) {
        const start = m.index;
        let piece = m[0];
        if (piece[0] === '@') {
            if (start > 0 && /[A-Za-z0-9_]/.test(text[start - 1])) continue;   // part of a word or email
            if (!isKnownUsername(piece.slice(1))) continue;                      // not a real user: plain text
            if (start > last) el.append(document.createTextNode(text.slice(last, start)));
            const tag = document.createElement('span');
            tag.className = 'mention' + (me && piece.slice(1).toLowerCase() === me.username ? ' me' : '');
            tag.textContent = piece;
            el.append(tag);
            last = start + piece.length;
        } else {
            piece = piece.replace(/[.,!?:;'")\]}]+$/, '');          // punctuation after a link is not part of it
            if (!/^https?:\/\/[^/\s]+/i.test(piece)) continue;
            if (start > last) el.append(document.createTextNode(text.slice(last, start)));
            const a = document.createElement('a');
            a.className = 'msg-link';
            a.href = piece;
            a.target = '_blank';
            a.rel = 'noopener noreferrer';
            a.textContent = piece;
            el.append(a);
            last = start + piece.length;
            re.lastIndex = last;
        }
    }
    if (last < text.length) el.append(document.createTextNode(text.slice(last)));
}

const findRow = (mid) => $('messages').querySelector(`[data-mid="${mid}"]`);

function addMessage(mid, m, stick, index) {
    const row = document.createElement('div');
    row.className = 'message';
    row.dataset.mid = mid;
    row._r = m.reactions || {};

    // system lines (like "someone left") are just a centred note: no avatar, no tools
    if (m.system) {
        row.className = 'message system-msg';
        const note = document.createElement('div');
        note.className = 'system-text';
        note.textContent = m.text;
        row.append(note);
        const sysList = $('messages');
        sysList.insertBefore(row, sysList.children[index] || null);
        regroup(row.nextElementSibling);
        return;
    }

    row.dataset.uid = m.uid;
    row._reply = !!m.replyTo;

    const av = document.createElement('img');
    av.className = 'avatar';
    av.dataset.uid = m.uid;
    av.alt = '';
    av.src = avatarOf(m.uid);

    const col = document.createElement('div');
    col.className = 'msg-col';

    // the message this one replies to (shown small, above the message)
    if (m.replyTo) {
        const q = document.createElement('div');
        q.className = 'reply-quote';
        q.title = 'Go to message';
        const qn = document.createElement('span');
        qn.className = 'rq-name';
        qn.dataset.nameUid = m.replyTo.uid;
        qn.dataset.fallback = m.replyTo.username;
        qn.textContent = nameOf(m.replyTo.uid, m.replyTo.username);
        const qt = document.createElement('span');
        qt.className = 'rq-text';
        qt.textContent = m.replyTo.text;
        q.append(qn, qt);
        q.onclick = () => {
            const target = findRow(m.replyTo.mid);
            if (!target) return;
            target.scrollIntoView({ block: 'center', behavior: 'smooth' });
            target.classList.add('flash');
            setTimeout(() => target.classList.remove('flash'), 1500);
        };
        col.append(q);
    }

    const head = document.createElement('div');
    head.className = 'msg-head';
    const name = document.createElement('span');
    name.className = 'msg-name';
    name.dataset.nameUid = m.uid;
    name.dataset.fallback = m.username;
    name.title = 'View profile';
    name.onclick = () => openUserProfile(m.uid);
    name.textContent = nameOf(m.uid, m.username);
    const time = document.createElement('span');
    time.className = 'msg-time';
    time.textContent = m.createdAt
        ? m.createdAt.toDate().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
        : '';
    head.append(name, time);
    col.append(head);

    row._text = m.text || '';
    if (m.text) {
        const body = document.createElement('div');
        body.className = 'msg-text';
        renderText(body, m.text);         // text nodes only = safe from HTML injection
        col.append(body);
        row._body = body;

        // small "(Edited)" note under the message (only shown once it has been edited)
        const edited = document.createElement('div');
        edited.className = 'msg-edited';
        edited.textContent = '(Edited)';
        edited.hidden = !m.edited;
        col.append(edited);
        row._edited = edited;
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

    const gidHere = activeGid;
    if (m.file && FILE_TYPES_OK.includes(m.file.type)) {
        row._file = m.file;
        col.append(buildFileCard(gidHere, m.file));
    }

    const yt = m.text ? findYouTube(m.text) : null;
    if (yt) col.append(buildYouTube(yt, stick));

    const reactions = document.createElement('div');
    reactions.className = 'reactions';
    col.append(reactions);

    // hover tools: reply + react (everyone), edit (your own messages), delete (your own, or the group owner's)
    const tools = document.createElement('div');
    tools.className = 'msg-tools';
    const rp = document.createElement('button');
    rp.type = 'button';
    rp.title = 'Reply';
    rp.append(toolIcon('icon-reply.svg'));
    rp.onclick = () => startReply({
        mid,
        uid: m.uid,
        username: m.username,
        text: m.text ? m.text.slice(0, 120) : '[image]',
    });
    tools.append(rp);
    const rb = document.createElement('button');
    rb.type = 'button';
    rb.className = 'react-btn';
    rb.title = 'Add reaction';
    rb.append(toolIcon('icon-react.png'));
    rb.onclick = () => openReactPanel(rb, mid);
    tools.append(rb);
    const mine = !!me && m.uid === me.uid;
    if (mine && m.text) {
        const ed = document.createElement('button');
        ed.type = 'button';
        ed.title = 'Edit message';
        ed.append(toolIcon(PENCIL_ICON));
        ed.onclick = () => startEdit(mid);
        tools.append(ed);
    }
    if (isOwner() || mine) {
        const del = document.createElement('button');
        del.type = 'button';
        del.title = 'Delete message';
        del.append(toolIcon('icon-delete.png'));
        del.onclick = () => deleteMessage(mid);
        tools.append(del);
    }

    // small time shown in the picture's place when you hover a stacked message
    const gt = document.createElement('span');
    gt.className = 'gtime';
    gt.textContent = time.textContent;

    row.append(av, col, tools, gt);
    renderReactions(row);

    // on touch screens there is no hover: tap a message to show its tools
    if (window.matchMedia('(hover: none)').matches) {
        row.onclick = (e) => {
            if (e.target.closest('button, a, video, .msg-img, .msg-name, .file-card, .yt-embed, .msg-edit')) return;
            row.classList.toggle('tools');
        };
    }

    const list = $('messages');
    list.insertBefore(row, list.children[index] || null);
    regroup(row);
    regroup(row.nextElementSibling);
}

// Discord-style stacking: a message straight after another one from the same person drops its
// name + picture (it is still its own message). Someone else's message, a system line or a reply
// in between brings the name + picture back.
function regroup(row) {
    if (!row || row.classList.contains('system-msg')) return;
    const prev = row.previousElementSibling;
    const stacked = !!prev
        && !prev.classList.contains('system-msg')
        && prev.dataset.uid === row.dataset.uid
        && !row._reply;
    row.classList.toggle('grouped', stacked);
}

function updateMessage(mid, m) {
    const row = findRow(mid);
    if (!row || row.classList.contains('system-msg')) return;
    row._r = m.reactions || {};
    renderReactions(row);

    // someone edited the message
    if (row._edited) row._edited.hidden = !m.edited;
    if ((m.text || '') !== row._text) {
        row._text = m.text || '';
        if (!row.classList.contains('editing')) { showBodyText(row); refreshEmbed(row); }
    }
}

// ---------- Editing your own messages ----------
const PENCIL_ICON = 'data:image/svg+xml,' + encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path fill="#ffffff" d="M3 17.25V21h3.75L17.81 9.94l-3.75-3.75L3 17.25zM20.71 7.04a1 1 0 0 0 0-1.41l-2.34-2.34a1 1 0 0 0-1.41 0l-1.83 1.83 3.75 3.75 1.83-1.83z"/></svg>'
);

function showBodyText(row) {
    if (!row._body) return;
    row._body.replaceChildren();
    renderText(row._body, row._text);
}

// the YouTube player under a message follows the message's text
function refreshEmbed(row) {
    const old = row.querySelector('.yt-embed');
    if (old) old.remove();
    const yt = findYouTube(row._text);
    const reactions = row.querySelector('.reactions');
    if (yt && reactions) reactions.before(buildYouTube(yt, false));
}

function startEdit(mid) {
    const row = findRow(mid);
    if (!row || !row._body || row.classList.contains('editing')) return;
    const gid = activeGid;
    row.classList.add('editing');

    const input = document.createElement('input');
    input.className = 'msg-edit';
    input.maxLength = 1000;
    input.autocomplete = 'off';
    input.value = row._text;

    const actions = document.createElement('div');
    actions.className = 'msg-edit-actions';
    const save = document.createElement('button');
    save.type = 'button';
    save.className = 'msg-edit-btn';
    save.textContent = 'Save';
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.className = 'msg-edit-btn';
    cancel.textContent = 'Cancel';
    const hint = document.createElement('span');
    hint.textContent = ' · enter to save, esc to cancel';
    actions.append(save, document.createTextNode(' · '), cancel, hint);

    const close = () => {
        row.classList.remove('editing');
        showBodyText(row);
    };

    const submit = async () => {
        const text = input.value.trim();
        if (text === row._text) { close(); return; }
        if (!text && !row.querySelector('.msg-img, .file-card')) {
            alert("A message can't be empty. Use the delete button to remove it instead.");
            return;
        }
        save.disabled = true;
        try {
            await groupRef(gid).collection('messages').doc(mid).update({ text, edited: true });
        } catch (err) {
            save.disabled = false;
            alert(err.code === 'permission-denied'
                ? 'Could not edit. Make sure the new rules are published in Firebase.'
                : 'Could not edit: ' + err.message);
            return;
        }
        row._text = text;
        if (row._edited) row._edited.hidden = false;
        close();
        refreshEmbed(row);
    };

    input.onkeydown = (e) => {
        if (e.key === 'Enter') { e.preventDefault(); submit(); }
        else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
    };
    save.onclick = submit;
    cancel.onclick = close;

    row._body.replaceChildren(input, actions);
    input.focus();
    input.setSelectionRange(input.value.length, input.value.length);
}

function removeMessage(mid) {
    const row = findRow(mid);
    if (!row) return;
    const next = row.nextElementSibling;
    row.remove();
    regroup(next);
}

async function deleteMessage(mid) {
    if (!confirm('Delete this message for everyone?')) return;
    const f = (findRow(mid) || {})._file;
    const gid = activeGid;
    try {
        await messageRef(mid).delete();
        if (f) deleteChunks(gid, f);
    } catch (err) {
        alert('Could not delete: ' + err.message);
    }
}

// ---------- Files (.mp4 / .mov / .txt) ----------
// Firebase Storage needs a paid plan now, so a file is cut into ~500 KB pieces that are kept in
// the group's "chunks" collection. It is only downloaded when someone presses Load / View.
const FILE_TYPES = { mp4: 'video/mp4', mov: 'video/quicktime', txt: 'text/plain' };
const FILE_TYPES_OK = Object.values(FILE_TYPES);
const MAX_FILE_BYTES = 30 * 1024 * 1024;     // keep the same number in the Firestore rules
const CHUNK_BYTES = 512 * 1024;
const fileCache = new Map();                 // file id -> Blob (so it's only downloaded once)
let pendingFile = null;
let uploading = false;

const fmtSize = (n) => n >= 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB';
const makeFileId = () => Array.from(crypto.getRandomValues(new Uint8Array(12)),
    (b) => 'abcdefghijklmnopqrstuvwxyz0123456789'[b % 36]).join('');
const chunkRef = (gid, fid, i) => groupRef(gid).collection('chunks').doc(fid + '_' + i);

function readBase64(blob) {
    return new Promise((resolve, reject) => {
        const r = new FileReader();
        r.onload = () => resolve(String(r.result).split(',')[1] || '');
        r.onerror = () => reject(new Error('Could not read that file.'));
        r.readAsDataURL(blob);
    });
}

function base64ToBytes(b64) {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
}

function deleteChunks(gid, f) {
    const jobs = [];
    for (let i = 0; i < f.chunks; i++) jobs.push(chunkRef(gid, f.id, i).delete().catch(() => {}));
    return Promise.all(jobs);
}

async function uploadFile(gid, file, onProgress) {
    const ext = (file.name.split('.').pop() || '').toLowerCase();
    const type = FILE_TYPES[ext];
    const meta = {
        id: makeFileId(),
        name: file.name.slice(0, 120),
        type,
        size: file.size,
        chunks: Math.ceil(file.size / CHUNK_BYTES),
    };
    try {
        for (let i = 0; i < meta.chunks; i++) {
            const data = await readBase64(file.slice(i * CHUNK_BYTES, (i + 1) * CHUNK_BYTES));
            await chunkRef(gid, meta.id, i).set({ uid: me.uid, data, createdAt: serverTime() });
            onProgress(i + 1, meta.chunks);
        }
    } catch (err) {
        await deleteChunks(gid, meta);
        throw err;
    }
    return meta;
}

async function getFileBlob(gid, f, onProgress) {
    if (fileCache.has(f.id)) return fileCache.get(f.id);
    const parts = [];
    for (let i = 0; i < f.chunks; i++) {
        const snap = await chunkRef(gid, f.id, i).get();
        if (!snap.exists) throw new Error('This file is missing (it may have been deleted).');
        parts.push(base64ToBytes(snap.data().data));
        if (onProgress) onProgress(i + 1, f.chunks);
    }
    const blob = new Blob(parts, { type: f.type });
    fileCache.set(f.id, blob);
    return blob;
}

function setPendingFile(f) {
    clearPending();
    pendingFile = f;
    $('pending-file-name').textContent = f.name + ' (' + fmtSize(f.size) + ')';
    $('pending-file').hidden = false;
}
function clearPendingFile() {
    pendingFile = null;
    $('pending-file').hidden = true;
    $('pending-file-name').textContent = '';
}

function buildFileCard(gid, f) {
    const isVideo = f.type.startsWith('video/');
    const card = document.createElement('div');
    card.className = 'file-card';

    const head = document.createElement('div');
    head.className = 'file-head';
    const icon = document.createElement('span');
    icon.className = 'file-icon';
    icon.textContent = isVideo ? '🎬' : '📄';
    const name = document.createElement('span');
    name.className = 'file-name';
    name.textContent = f.name;
    const size = document.createElement('span');
    size.className = 'file-size';
    size.textContent = fmtSize(f.size);
    head.append(icon, name, size);

    const body = document.createElement('div');
    body.className = 'file-body';
    const actions = document.createElement('div');
    actions.className = 'file-actions';
    const main = document.createElement('button');
    main.type = 'button';
    main.textContent = isVideo ? 'Load video' : 'View';
    const dl = document.createElement('button');
    dl.type = 'button';
    dl.textContent = 'Download';
    actions.append(main, dl);
    card.append(head, body, actions);

    const note = (t) => { body.textContent = t; };
    const fetchIt = async (btn, label) => {
        btn.disabled = true;
        try {
            return await getFileBlob(gid, f, (i, n) => { btn.textContent = 'Loading ' + i + '/' + n + '…'; });
        } catch (err) {
            note(err.message);
            return null;
        } finally {
            btn.disabled = false;
            btn.textContent = label;
        }
    };

    main.onclick = async () => {
        const blob = await fetchIt(main, isVideo ? 'Load video' : 'View');
        if (!blob) return;
        body.textContent = '';
        if (isVideo) {
            const v = document.createElement('video');
            v.controls = true;
            v.playsInline = true;
            v.preload = 'metadata';
            v.src = URL.createObjectURL(blob);
            body.append(v);
            main.hidden = true;
        } else {
            const text = await blob.text();
            const pre = document.createElement('pre');
            pre.className = 'file-text';
            pre.textContent = text.length > 20000 ? text.slice(0, 20000) + '\n… (download to see the rest)' : text;
            body.append(pre);
            main.hidden = true;
        }
    };

    dl.onclick = async () => {
        const blob = await fetchIt(dl, 'Download');
        if (!blob) return;
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = f.name;
        document.body.append(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    };
    return card;
}

// ---------- YouTube links turn into a player ----------
function findYouTube(text) {
    const urls = text.match(/https?:\/\/[^\s<>"]+/gi) || [];
    for (const raw of urls) {
        let u;
        try { u = new URL(raw.replace(/[.,!?:;'")\]}]+$/, '')); } catch (_) { continue; }
        const host = u.hostname.replace(/^(www|m|music)\./, '');
        let id = null;
        if (host === 'youtu.be') id = u.pathname.slice(1).split('/')[0];
        else if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
            const p = u.pathname.split('/').filter(Boolean);
            if (p[0] === 'watch') id = u.searchParams.get('v');
            else if (['shorts', 'embed', 'live', 'v'].includes(p[0])) id = p[1];
        }
        if (!id || !/^[A-Za-z0-9_-]{11}$/.test(id)) continue;

        let start = 0;
        const t = u.searchParams.get('t') || u.searchParams.get('start') || '';
        const parts = t.match(/^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s?)?$/);
        if (parts) start = (+parts[1] || 0) * 3600 + (+parts[2] || 0) * 60 + (+parts[3] || 0);
        return { id, start };
    }
    return null;
}

function buildYouTube(yt, stick) {
    const box = document.createElement('div');
    box.className = 'yt-embed';
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'yt-thumb';
    btn.title = 'Play video';
    const img = document.createElement('img');
    img.alt = 'YouTube video';
    img.onload = () => { if (stick) $('messages').scrollTop = $('messages').scrollHeight; };
    img.src = 'https://i.ytimg.com/vi/' + yt.id + '/hqdefault.jpg';
    const play = document.createElement('span');
    play.className = 'yt-play';
    btn.append(img, play);
    btn.onclick = () => {
        const f = document.createElement('iframe');
        f.src = 'https://www.youtube-nocookie.com/embed/' + yt.id + '?autoplay=1&rel=0' + (yt.start ? '&start=' + yt.start : '');
        f.title = 'YouTube video';
        f.allow = 'accelerometer; autoplay; encrypted-media; picture-in-picture; fullscreen';
        f.allowFullscreen = true;
        f.referrerPolicy = 'strict-origin-when-cross-origin';
        box.replaceChildren(f);
    };
    box.append(btn);
    return box;
}

// ---------- Replies ----------
let replyingTo = null;     // { mid, uid, username, text } of the message you're answering

function startReply(r) {
    replyingTo = r;
    $('replying-text').textContent = 'Replying to ' + nameOf(r.uid, r.username) + ': ' + r.text;
    $('replying').hidden = false;
    $('text').focus();
}

function clearReply() {
    replyingTo = null;
    $('replying').hidden = true;
}
$('replying-x').onclick = clearReply;

// ---------- @mention notifications ----------
// Every group you're in is watched for new messages that contain @yourname.
// (This works while the site is open in a tab. A closed tab can't be notified without a server.)
const repliesToMe = (m) => !!me && !!m.replyTo && m.replyTo.uid === me.uid;
const mentionsMe = (text) => !!me && !!text
    && new RegExp('(^|[^A-Za-z0-9_])@' + me.username + '(?![A-Za-z0-9_])', 'i').test(text);

function watchMentions(gid) {
    if (notifUnsubs[gid]) return;
    let ready = false;
    notifUnsubs[gid] = groupRef(gid).collection('messages')
        .orderBy('createdAt').limitToLast(1)
        .onSnapshot((snap) => {
            if (!ready) { ready = true; return; }          // first result = old message, ignore
            snap.docChanges().forEach((ch) => {
                if (ch.type !== 'added') return;
                const m = ch.doc.data({ serverTimestamps: 'estimate' });
                if (!m.createdAt || Date.now() - m.createdAt.toMillis() > 60000) return;
                if (!me || m.uid === me.uid || !(mentionsMe(m.text) || repliesToMe(m))) return;
                notifyMention(gid, m);
            });
        }, () => { delete notifUnsubs[gid]; });
}

function playMentionSound() {
    try {
        mentionSound.currentTime = 0;
        const p = mentionSound.play();
        if (p && p.catch) p.catch(() => {});
    } catch (_) { /* ignore */ }
}

let toastTimer = null;
function showToast(text, onClick) {
    let t = $('toast');
    if (!t) {
        t = document.createElement('button');
        t.id = 'toast';
        t.type = 'button';
        document.body.append(t);
    }
    t.textContent = text;
    t.hidden = false;
    t.onclick = () => { t.hidden = true; if (onClick) onClick(); };
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.hidden = true; }, 7000);
}

function notifyMention(gid, m) {
    playMentionSound();
    const g = groups[gid];
    const verb = repliesToMe(m) && !mentionsMe(m.text) ? ' replied to you in ' : ' mentioned you in ';
    const title = nameOf(m.uid, m.username) + verb + (g ? g.name : 'a group');
    if (document.visibilityState !== 'visible' && 'Notification' in window && Notification.permission === 'granted') {
        try {
            const n = new Notification(title, { body: (m.text || '[image]').slice(0, 140), tag: 'acecord-' + gid });
            n.onclick = () => { window.focus(); selectGroup(gid); n.close(); };
        } catch (_) { /* some phones don't allow this */ }
    } else if (gid !== activeGid) {
        showToast(title, () => selectGroup(gid));
    }
}

// Ask for permission to show desktop notifications (once, after your first click)
let askedNotify = false;
document.addEventListener('click', () => {
    if (askedNotify || !me) return;
    askedNotify = true;
    if ('Notification' in window && Notification.permission === 'default') {
        try { Notification.requestPermission(); } catch (_) { /* ignore */ }
    }
});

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

// ---------- Picture cropper (profile pictures + group icons) ----------
// Lets the person drag + zoom the picture inside a square before it is saved.
let cropCancel = null;

async function cropImage(file, maxChars) {
    if (!/^image\/(png|jpeg)$/.test(file.type)) throw new Error('Only .png and .jpeg files are allowed.');
    const img = await loadImage(file);

    return new Promise((resolve) => {
        const modal = $('crop-modal');
        const canvas = $('crop-canvas');
        const slider = $('crop-zoom');
        const ctx = canvas.getContext('2d');
        const S = canvas.width;
        const base = Math.max(S / img.width, S / img.height);    // smallest size that still fills the square
        let zoom = 1;
        let x = (S - img.width * base) / 2;
        let y = (S - img.height * base) / 2;
        let drag = null;

        const scale = () => base * zoom;
        const clamp = () => {
            x = Math.min(0, Math.max(S - img.width * scale(), x));
            y = Math.min(0, Math.max(S - img.height * scale(), y));
        };
        const render = (c, size) => {
            const k = size / S;
            c.fillStyle = '#fff';
            c.fillRect(0, 0, size, size);
            c.drawImage(img, x * k, y * k, img.width * scale() * k, img.height * scale() * k);
        };
        const paint = () => {
            render(ctx, S);
            // darken everything outside the circle (pictures are shown round)
            ctx.save();
            ctx.fillStyle = 'rgba(8, 0, 24, 0.62)';
            ctx.beginPath();
            ctx.rect(0, 0, S, S);
            ctx.arc(S / 2, S / 2, S / 2 - 2, 0, Math.PI * 2, true);
            ctx.fill('evenodd');
            ctx.restore();
            ctx.strokeStyle = 'rgba(255, 255, 255, 0.85)';
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.arc(S / 2, S / 2, S / 2 - 2, 0, Math.PI * 2);
            ctx.stroke();
        };
        const setZoom = (z) => {
            z = Math.min(4, Math.max(1, z));
            const cx = (S / 2 - x) / scale();       // keep the middle of the square where it is
            const cy = (S / 2 - y) / scale();
            zoom = z;
            x = S / 2 - cx * scale();
            y = S / 2 - cy * scale();
            clamp();
            slider.value = String(zoom);
            paint();
        };
        const exportImage = () => {
            for (const size of [256, 192, 128]) {
                const c = document.createElement('canvas');
                c.width = size;
                c.height = size;
                render(c.getContext('2d'), size);
                for (const q of [0.9, 0.8, 0.7, 0.6]) {
                    const data = c.toDataURL('image/jpeg', q);
                    if (data.length <= maxChars) return data;
                }
            }
            throw new Error('That image is too big. Try a smaller one.');
        };
        const finish = (value) => {
            modal.hidden = true;
            cropCancel = null;
            resolve(value);
        };

        canvas.onpointerdown = (e) => {
            canvas.setPointerCapture(e.pointerId);
            drag = { px: e.clientX, py: e.clientY, x, y };
        };
        canvas.onpointermove = (e) => {
            if (!drag) return;
            const k = S / canvas.getBoundingClientRect().width;
            x = drag.x + (e.clientX - drag.px) * k;
            y = drag.y + (e.clientY - drag.py) * k;
            clamp();
            paint();
        };
        canvas.onpointerup = canvas.onpointercancel = () => { drag = null; };
        canvas.onwheel = (e) => {
            e.preventDefault();
            setZoom(zoom * (e.deltaY < 0 ? 1.08 : 1 / 1.08));
        };
        slider.oninput = () => setZoom(parseFloat(slider.value));
        $('crop-cancel').onclick = () => finish(null);
        $('crop-save').onclick = () => {
            try { finish(exportImage()); }
            catch (err) { alert(err.message); }
        };

        cropCancel = () => finish(null);
        slider.value = '1';
        modal.hidden = false;
        paint();
    });
}

function setPending(data) {
    clearPendingFile();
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

// one "Upload media" button: pictures are shrunk and sent inside the message,
// videos and text files are uploaded in pieces (see Files above)
$('add-media').onclick = () => { $('plus-menu').hidden = true; $('media-file').click(); };
$('media-file').onchange = async () => {
    const f = $('media-file').files[0];
    $('media-file').value = '';
    if (!f) return;
    const ext = (f.name.split('.').pop() || '').toLowerCase();

    if (['png', 'jpg', 'jpeg'].includes(ext) || f.type === 'image/png' || f.type === 'image/jpeg') {
        try { setPending(await shrinkImage(f, 900, 800000)); }
        catch (err) { alert(err.message); }
        return;
    }

    if (!FILE_TYPES[ext]) { alert('Only .png, .jpeg, .mp4, .mov and .txt files can be uploaded.'); return; }
    if (f.size === 0) { alert('That file is empty.'); return; }
    if (f.size > MAX_FILE_BYTES) {
        alert('That file is ' + fmtSize(f.size) + '. The limit is ' + fmtSize(MAX_FILE_BYTES) + '.');
        return;
    }
    setPendingFile(f);
};
$('pending-x').onclick = clearPending;
$('pending-file-x').onclick = () => { if (!uploading) clearPendingFile(); };

// ---------- Someone's profile pop-up ----------
function openUserProfile(uid) {
    if (!usersById[uid]) return;
    viewingUid = uid;
    renderUserProfile();
    $('user-modal').hidden = false;
}

function closeUserProfile() {
    $('user-modal').hidden = true;
    viewingUid = null;
    $('up-fx').removeAttribute('src');
}

function renderUserProfile() {
    const u = usersById[viewingUid];
    if (!u) { closeUserProfile(); return; }
    const src = u.avatar || DEFAULT_AVATAR;
    if ($('up-avatar').getAttribute('src') !== src) $('up-avatar').src = src;
    $('up-name').textContent = u.displayName || u.username;
    $('up-username').textContent = '@' + u.username;
    const bio = $('up-bio');
    bio.textContent = u.bio || 'No bio yet.';
    bio.classList.toggle('empty', !u.bio);

    const fx = EFFECTS[u.effect];
    const img = $('up-fx');
    if (fx) {
        if (img.getAttribute('src') !== fx.gif) img.src = fx.gif;
        img.alt = fx.name;
        img.hidden = false;
    } else {
        img.hidden = true;
        img.removeAttribute('src');
    }
}

$('up-close').onclick = closeUserProfile;
$('user-modal').onclick = (e) => { if (e.target === $('user-modal')) closeUserProfile(); };

// ---------- Edit profile window ----------
// Nothing in this window is sent until "Save Profile" is pressed. Closing the window
// (X, clicking outside, Esc) throws the changes away.
const pf = { avatar: null, effect: null };      // picture / effect picked but not saved yet

// Display names may only use Latin letters (digits, spaces, punctuation and emoji are fine)
function isLatinText(s) {
    for (const ch of String(s)) {
        if (/\p{L}/u.test(ch) && !/\p{Script=Latin}/u.test(ch)) return false;
    }
    return true;
}

const myBio = () => (usersById[me.uid] && usersById[me.uid].bio) || '';
const NAME_COOLDOWN_MS = 60 * 60 * 1000;     // display name: one change per hour (keep the same in the Firestore rules)
const nameWaitMs = () => {
    const t = usersById[me.uid] && usersById[me.uid].displayNameChangedAt;
    return t ? Math.max(0, t.toMillis() + NAME_COOLDOWN_MS - Date.now()) : 0;
};
const myEffect = () => (usersById[me.uid] && usersById[me.uid].effect) || '';

function updateBioCount() {
    $('pf-bio-count').textContent = $('pf-bio').value.length + '/500';
}
$('pf-bio').oninput = updateBioCount;

// Profile effects: picking one only highlights it, it is saved with Save Profile
function buildEffectPicker() {
    const box = $('pf-effects');
    box.innerHTML = '';
    const options = [['', 'None', null], ...Object.entries(EFFECTS).map(([id, fx]) => [id, fx.name, fx.thumb])];
    options.forEach(([id, label, thumb]) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'fx-opt';
        b.dataset.fx = id;
        b.title = label;
        if (thumb) {
            const img = document.createElement('img');
            img.src = thumb;
            img.alt = '';
            b.append(img);
        } else {
            const none = document.createElement('span');
            none.className = 'fx-none';
            none.textContent = '⊘';
            b.append(none);
        }
        const text = document.createElement('span');
        text.textContent = label;
        b.append(text);
        b.onclick = () => { pf.effect = id; markEffect(id); };
        box.append(b);
    });
}
buildEffectPicker();

function markEffect(id) {
    $('pf-effects').querySelectorAll('.fx-opt').forEach((b) => {
        b.classList.toggle('on', b.dataset.fx === id);
    });
}

// keeps the picker in step with the saved profile (unless you have picked something new)
function refreshProfileExtras() {
    markEffect(pf.effect !== null ? pf.effect : myEffect());
}

function openProfile() {
    if (!me) return;
    pf.avatar = null;
    pf.effect = null;
    $('pf-name').value = nameOf(me.uid, me.username);
    $('pf-bio').value = myBio();
    $('pf-avatar').src = (usersById[me.uid] && usersById[me.uid].avatar) || DEFAULT_AVATAR;
    $('pf-msg').textContent = '';
    $('pf-msg').classList.remove('ok');
    $('pf-save').disabled = false;
    updateBioCount();
    refreshProfileExtras();
    $('profile-modal').hidden = false;
    $('pf-name').focus();
}

// closing = cancel: nothing is sent
function closeProfile() {
    $('profile-modal').hidden = true;
    pf.avatar = null;
    pf.effect = null;
    $('pf-avatar').src = (me && usersById[me.uid] && usersById[me.uid].avatar) || DEFAULT_AVATAR;
}

// The database rules accept one kind of change per update, so each changed field is its own request.
// Only fields that actually changed are sent.
async function saveProfile() {
    if (!me) return;
    const msg = $('pf-msg');
    const fail = (t) => { msg.textContent = t; msg.classList.remove('ok'); };
    msg.textContent = '';

    const name = $('pf-name').value.trim();
    const bio = $('pf-bio').value.trim().slice(0, 500);
    if (!name) { fail('Enter a display name.'); return; }
    if (!isLatinText(name)) { fail('Display names can only use Latin letters (A-Z).'); return; }

    const changes = [];
    if (name !== nameOf(me.uid, me.username)) {
        const wait = nameWaitMs();
        if (wait > 0) {
            fail('You can change your display name again in ' + Math.ceil(wait / 60000) + ' min. Nothing was saved.');
            return;
        }
        changes.push({ displayName: name, displayNameChangedAt: serverTime() });
    }
    if (bio !== myBio()) changes.push({ bio });
    if (pf.effect !== null && pf.effect !== myEffect()) changes.push({ effect: pf.effect });
    if (pf.avatar) changes.push({ avatar: pf.avatar });
    if (!changes.length) { closeProfile(); return; }

    $('pf-save').disabled = true;
    try {
        for (const change of changes) await db.collection('users').doc(me.uid).update(change);
        closeProfile();
    } catch (err) {
        fail(err.code === 'permission-denied'
            ? 'Could not save. Make sure the rules are published in Firebase.'
            : err.message);
    } finally {
        $('pf-save').disabled = false;
    }
}

$('edit-profile').onclick = openProfile;
$('pf-close').onclick = closeProfile;
$('pf-save').onclick = saveProfile;
$('profile-modal').onclick = (e) => { if (e.target === $('profile-modal')) closeProfile(); };
$('pf-name').onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); saveProfile(); } };

// profile picture: shows a preview only, saved with Save Profile
$('pf-avatar-btn').onclick = () => $('avatar-file').click();
$('avatar-file').onchange = async () => {
    const f = $('avatar-file').files[0];
    $('avatar-file').value = '';
    if (!f) return;
    try {
        const data = await cropImage(f, 50000);
        if (!data) return;
        pf.avatar = data;
        $('pf-avatar').src = data;
    } catch (err) {
        $('pf-msg').textContent = err.message;
        $('pf-msg').classList.remove('ok');
    }
};

// ---------- Settings window (username, email, 2-step, password) ----------
function setMsg(el, text, ok) {
    el.textContent = text || '';
    el.classList.toggle('ok', !!ok);
}

function closeEditors() {
    ['st-user-form', 'st-email-form', 'st-2fa-form', 'st-pass-form'].forEach((id) => { $(id).hidden = true; });
    ['st-new-user', 'st-user-pass', 'st-new-email', 'st-email-pass', 'st-2fa-pass',
        'st-pass-cur', 'st-pass-new', 'st-pass-new2'].forEach((id) => { $(id).value = ''; });
    ['st-user-msg', 'st-email-msg', 'st-2fa-msg', 'st-pass-msg'].forEach((id) => setMsg($(id), ''));
}

// Email row + 2-step row (the 2-step row only shows once a real email is linked)
function renderEmailRows() {
    const user = auth.currentUser;
    if (!me || !user) return;
    const linked = hasRealEmail(user);
    const pending = lsGet('pendingEmail') || '';
    if (linked && pending && user.email === pending) lsSet('pendingEmail', '');

    $('st-email').textContent = linked
        ? user.email
        : (pending ? 'Waiting for you to verify ' + pending : 'Not linked');
    $('st-edit-email').textContent = linked ? 'Change' : 'Link';

    const on = !!(usersById[me.uid] && usersById[me.uid].twoFactor);
    $('st-2fa-row').hidden = !linked;
    $('st-2fa-value').textContent = on ? 'On' : 'Off';
    $('st-2fa-toggle').textContent = on ? 'Turn off' : 'Turn on';
    if (!linked) $('st-2fa-form').hidden = true;
}

function openSettings() {
    if (!me) return;
    $('st-username').textContent = '@' + me.username;
    $('st-id').textContent = '#' + me.userNumber;
    closeEditors();
    renderEmailRows();
    $('settings-modal').hidden = false;
    // pick up an email that was just verified (can fail if the login needs refreshing: ignore)
    if (auth.currentUser) auth.currentUser.reload().then(renderEmailRows).catch(() => {});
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
$('st-edit-email').onclick = () => {
    const wasClosed = $('st-email-form').hidden;
    closeEditors();
    if (wasClosed) { $('st-email-form').hidden = false; $('st-new-email').focus(); }
};
$('st-2fa-toggle').onclick = () => {
    const wasClosed = $('st-2fa-form').hidden;
    closeEditors();
    if (wasClosed) { $('st-2fa-form').hidden = false; $('st-2fa-pass').focus(); }
};
$('st-edit-pass').onclick = () => {
    const wasClosed = $('st-pass-form').hidden;
    closeEditors();
    if (wasClosed) { $('st-pass-form').hidden = false; $('st-pass-cur').focus(); }
};
$('st-user-cancel').onclick = closeEditors;
$('st-email-cancel').onclick = closeEditors;
$('st-2fa-cancel').onclick = closeEditors;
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

    if (!/^[a-z0-9_]{3,20}$/.test(next)) { setMsg(msg, 'Username: 3-20 characters, Latin letters (A-Z), numbers and _ only.'); return; }
    if (next === me.username) { setMsg(msg, 'That is already your username.'); return; }
    if (!pass) { setMsg(msg, 'Enter your current password.'); return; }

    $('st-user-save').disabled = true;
    try {
        const user = await reauth(pass);

        try {
            if ((await usernameRef(next).get()).exists) throw new Error('That username is taken.');
        } catch (err) {
            if (err.code !== 'permission-denied') throw err;     // rules not published yet: old check below
        }

        if (hasRealEmail(user)) {
            // the login email is the real one, so only the profile and the lookup entry change
            const batch = db.batch();
            batch.delete(usernameRef(me.username));
            batch.set(usernameRef(next), { uid: me.uid, email: user.email });
            batch.update(db.collection('users').doc(me.uid), { username: next });
            try {
                await batch.commit();
            } catch (err) {
                throw new Error(err.code === 'permission-denied'
                    ? 'Could not change the username. Make sure the new rules are published in Firebase.'
                    : err.message);
            }
        } else {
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
            // keep the lookup entry in step (best effort)
            usernameRef(me.username).delete().catch(() => {});
            usernameRef(next).set({ uid: me.uid, email: toEmail(next) }).catch(() => {});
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

// Link (or change) the email. Firebase emails a verification link; the login email only
// switches once that link is clicked. The lookup entry is saved first, so logging in by
// username keeps working afterwards.
$('st-email-form').onsubmit = async (e) => {
    e.preventDefault();
    const msg = $('st-email-msg');
    setMsg(msg, '');
    const email = $('st-new-email').value.trim().toLowerCase();
    const pass = $('st-email-pass').value;

    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { setMsg(msg, 'Enter a valid email address.'); return; }
    if (email.endsWith(FAKE_DOMAIN)) { setMsg(msg, 'Use your real email address.'); return; }
    if (!pass) { setMsg(msg, 'Enter your current password.'); return; }

    $('st-email-save').disabled = true;
    try {
        const user = await reauth(pass);
        if (user.email === email) throw new Error('That email is already linked.');

        try {
            await usernameRef(me.username).set({ uid: me.uid, email });
        } catch (err) {
            throw new Error(err.code === 'permission-denied'
                ? 'Could not save it. Make sure the new rules are published in Firebase.'
                : err.message);
        }

        try {
            await user.verifyBeforeUpdateEmail(email, { url: location.origin + location.pathname });
        } catch (err) {
            // put the lookup entry back the way it was
            await usernameRef(me.username).set({ uid: me.uid, email: user.email }).catch(() => {});
            if (err.code === 'auth/email-already-in-use') throw new Error('That email is already used by another account.');
            if (err.code === 'auth/operation-not-allowed') {
                throw new Error('Firebase is blocking this. Turn off "Email enumeration protection" in Firebase (Authentication > Settings), then try again.');
            }
            if (err.code === 'auth/unauthorized-continue-uri') {
                throw new Error('Add this website to Authentication > Settings > Authorized domains in Firebase.');
            }
            if (err.code === 'auth/too-many-requests') throw new Error('Too many attempts. Try again later.');
            throw err;
        }

        lsSet('pendingEmail', email);
        renderEmailRows();
        $('st-email-pass').value = '';
        setMsg(msg, 'Verification link sent to ' + email + '. Click it, then log in again.', true);
        setTimeout(() => { if (!$('st-email-form').hidden) closeEditors(); }, 4000);
    } catch (err) {
        setMsg(msg, err.message || 'Something went wrong.');
    } finally {
        $('st-email-save').disabled = false;
    }
};

// Turn 2-step on or off (asks for your password first)
$('st-2fa-form').onsubmit = async (e) => {
    e.preventDefault();
    const msg = $('st-2fa-msg');
    setMsg(msg, '');
    const pass = $('st-2fa-pass').value;
    if (!pass) { setMsg(msg, 'Enter your current password.'); return; }
    const turnOn = !(usersById[me.uid] && usersById[me.uid].twoFactor);

    $('st-2fa-save').disabled = true;
    try {
        const user = await reauth(pass);
        if (turnOn) {
            if (!hasRealEmail(user)) throw new Error('Link an email first.');
            // sending a test link proves email sign-in works, so you can't lock yourself out
            try { await sendTwoFactorEmail(user.email); }
            catch (err) { throw new Error(twoFactorError(err)); }
        }
        try {
            await db.collection('users').doc(me.uid).update({ twoFactor: turnOn });
        } catch (err) {
            throw new Error(err.code === 'permission-denied'
                ? 'Could not save it. Make sure the new rules are published in Firebase.'
                : err.message);
        }
        if (turnOn) trustThisBrowser(me.uid);            // you are already signed in here
        $('st-2fa-pass').value = '';
        setMsg(msg, turnOn ? '2-step is on. We emailed a test link, you can ignore it.' : '2-step is off.', true);
        setTimeout(() => { if (!$('st-2fa-form').hidden) closeEditors(); }, 2200);
    } catch (err) {
        setMsg(msg, err.message || 'Something went wrong.');
    } finally {
        $('st-2fa-save').disabled = false;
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
    if (cropCancel) { cropCancel(); return; }
    reactPanel.hidden = true;
    if (!$('user-modal').hidden) closeUserProfile();
    else if (!$('settings-modal').hidden) closeSettings();
    else if (!$('profile-modal').hidden) closeProfile();
    else if (!$('manage-modal').hidden) closeManage();
    else if (!$('group-modal').hidden) $('group-modal').hidden = true;
    else if (!$('join-modal').hidden) $('join-modal').hidden = true;
    else if (!$('friend-modal').hidden) $('friend-modal').hidden = true;
    else if (replyingTo) clearReply();
});

// ---------- Typing indicator ----------
// While you type, a tiny "typing" document (yours only) is refreshed every few seconds. Everybody
// else in the group listens to those documents and shows who is typing above the message bar.
const TYPING_REFRESH_MS = 3000;   // how often your "typing" marker is refreshed while you keep typing
const TYPING_SHOW_MS = 5000;      // somebody counts as typing for this long after their last update
let typingUnsub = null;
let typingUsers = {};             // uid -> { username, until }
let typingTick = null;
let typingGid = null;             // the group where our own marker currently is
let typingSentAt = 0;
let typingIdleTimer = null;

const typingDoc = (gid) => groupRef(gid).collection('typing').doc(me.uid);

function listenTyping(gid) {
    stopTypingListener();
    typingUsers = {};
    renderTyping();
    typingUnsub = groupRef(gid).collection('typing').onSnapshot((snap) => {
        const now = Date.now();
        snap.docChanges().forEach((ch) => {
            const uid = ch.doc.id;
            if (!me || uid === me.uid) return;
            if (ch.type === 'removed') { delete typingUsers[uid]; return; }
            const d = ch.doc.data({ serverTimestamps: 'estimate' });
            const at = d.at ? d.at.toMillis() : now;
            if (now - at > TYPING_SHOW_MS + 3000) { delete typingUsers[uid]; return; }   // old leftover
            typingUsers[uid] = { username: d.username, until: now + TYPING_SHOW_MS };
        });
        renderTyping();
    }, (err) => console.error('Typing listener failed:', err));
    typingTick = setInterval(renderTyping, 1000);   // lets people drop off when they stop typing
}

function stopTypingListener() {
    if (typingUnsub) { typingUnsub(); typingUnsub = null; }
    clearInterval(typingTick);
    typingTick = null;
    typingUsers = {};
    renderTyping();
}

function renderTyping() {
    const box = $('typing');
    const now = Date.now();
    Object.keys(typingUsers).forEach((uid) => { if (typingUsers[uid].until < now) delete typingUsers[uid]; });
    const names = Object.keys(typingUsers).map((uid) => nameOf(uid, typingUsers[uid].username));

    let label = '';
    if (names.length === 1) label = names[0] + ' is typing';
    else if (names.length === 2) label = names[0] + ' and ' + names[1] + ' are typing';
    else if (names.length >= 3) label = 'Several people are typing';

    if (box._label === label) return;      // unchanged: leave the animation running
    box._label = label;
    box.replaceChildren();
    if (!label) return;
    const strong = document.createElement('strong');
    strong.textContent = label;
    const dots = document.createElement('span');
    dots.className = 'typing-dots';
    dots.append(document.createElement('i'), document.createElement('i'), document.createElement('i'));
    strong.append(dots);
    box.append(strong);
}

function typingPing() {
    if (!me || !activeGid) return;
    const v = $('text').value;
    clearTimeout(typingIdleTimer);
    if (!v.trim() || v.startsWith('/')) { clearTyping(); return; }
    typingIdleTimer = setTimeout(clearTyping, TYPING_SHOW_MS);
    const now = Date.now();
    if (typingGid === activeGid && now - typingSentAt < TYPING_REFRESH_MS) return;
    typingGid = activeGid;
    typingSentAt = now;
    typingDoc(activeGid).set({ username: me.username, at: serverTime() }).catch(() => {});
}

function clearTyping() {
    clearTimeout(typingIdleTimer);
    const gid = typingGid;
    typingGid = null;
    typingSentAt = 0;
    if (gid && me) typingDoc(gid).delete().catch(() => {});
}

$('text').addEventListener('input', typingPing);
window.addEventListener('pagehide', clearTyping);
// keep the cursor in the message box when the send button is pressed
$('send-btn').addEventListener('mousedown', (e) => e.preventDefault());

// ---------- @mention picker (like Discord) ----------
// Type @ and a list of the people in this group pops up above the message bar.
let mentionRange = null;        // { start, end } of the "@text" being typed
let mentionItems = [];
let mentionIndex = 0;

function mentionQuery() {
    const input = $('text');
    const pos = input.selectionStart == null ? input.value.length : input.selectionStart;
    const m = input.value.slice(0, pos).match(/(^|[^A-Za-z0-9_])@([A-Za-z0-9_]{0,20})$/);
    if (!m) return null;
    return { start: pos - m[2].length - 1, end: pos, query: m[2].toLowerCase() };
}

function closeMentionMenu() {
    mentionRange = null;
    mentionItems = [];
    $('mention-menu').hidden = true;
}

function updateMentionMenu() {
    const q = mentionQuery();
    if (!q || !me || !activeGid) { closeMentionMenu(); return; }

    const ranked = [];
    membersOfActive.forEach((uid) => {
        const u = usersById[uid];
        if (!u || !u.username) return;
        const shown = (u.displayName || u.username);
        const uname = u.username;
        const dname = shown.toLowerCase();
        let rank = -1;
        if (!q.query) rank = 0;
        else if (uname.startsWith(q.query)) rank = 0;
        else if (dname.startsWith(q.query)) rank = 1;
        else if (uname.includes(q.query) || dname.includes(q.query)) rank = 2;
        if (rank >= 0) ranked.push({ uid, shown, username: uname, rank });
    });
    ranked.sort((a, b) => (a.rank - b.rank) || a.shown.localeCompare(b.shown));
    mentionItems = ranked.slice(0, 25);

    if (!mentionItems.length) { closeMentionMenu(); return; }
    mentionRange = q;
    mentionIndex = Math.min(mentionIndex, mentionItems.length - 1);
    renderMentionMenu();
}

function renderMentionMenu() {
    const box = $('mention-menu');
    box.replaceChildren();
    mentionItems.forEach((it, i) => {
        const row = document.createElement('button');
        row.type = 'button';
        row.className = 'mention-item' + (i === mentionIndex ? ' active' : '');
        const img = document.createElement('img');
        img.className = 'avatar';
        img.alt = '';
        img.src = avatarOf(it.uid);
        const name = document.createElement('span');
        name.className = 'mi-name';
        name.textContent = it.shown;
        const user = document.createElement('span');
        user.className = 'mi-user';
        user.textContent = '@' + it.username;
        row.append(img, name, user);
        row.onmouseenter = () => {
            if (mentionIndex === i) return;
            mentionIndex = i;
            box.querySelectorAll('.mention-item').forEach((el, j) => el.classList.toggle('active', j === i));
        };
        row.onclick = () => pickMention(it);
        box.append(row);
    });
    box.hidden = false;
    const active = box.querySelector('.mention-item.active');
    if (active) active.scrollIntoView({ block: 'nearest' });
}

function pickMention(it) {
    const q = mentionRange || mentionQuery();
    if (!q) { closeMentionMenu(); return; }
    const input = $('text');
    const insert = '@' + it.username + ' ';
    input.value = input.value.slice(0, q.start) + insert + input.value.slice(q.end);
    const caret = q.start + insert.length;
    input.setSelectionRange(caret, caret);
    closeMentionMenu();
    input.focus();
    typingPing();
}

$('mention-menu').addEventListener('mousedown', (e) => e.preventDefault());   // keep the cursor in the message box
$('text').addEventListener('input', () => { mentionIndex = 0; updateMentionMenu(); });
$('text').addEventListener('click', updateMentionMenu);
$('text').addEventListener('blur', closeMentionMenu);
$('text').addEventListener('keyup', (e) => {
    if (['ArrowUp', 'ArrowDown', 'Enter', 'Tab', 'Escape', 'Shift', 'Control', 'Alt', 'Meta'].includes(e.key)) return;
    updateMentionMenu();
});
$('text').addEventListener('keydown', (e) => {
    if ($('mention-menu').hidden || !mentionItems.length || e.isComposing) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        const n = mentionItems.length;
        mentionIndex = (mentionIndex + (e.key === 'ArrowDown' ? 1 : n - 1)) % n;
        renderMentionMenu();
    } else if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        pickMention(mentionItems[mentionIndex]);
    } else if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        closeMentionMenu();
    }
});
$('send-form').addEventListener('submit', closeMentionMenu);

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

    if (isDmKey(activeGid)) { notice('Commands only work in groups.'); return; }
    if (cmd === 'leave') { await leaveGroup(); return; }

    if (cmd !== 'kick') {
        notice('Unknown command. Try: /kick user:name or /leave');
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

// /leave: posts "{username} didn't want to be apart of the fun." and then removes you from the group
async function leaveGroup() {
    const gid = activeGid;
    const g = groups[gid];
    if (!gid || !g) return;
    if (isOwner()) {
        notice("You made this group, so you can't leave it. Delete it from Manage Group instead.");
        return;
    }
    if (!confirm(`Leave "${g.name}"?`)) return;
    clearTyping();

    let leaveMsg = null;
    try {
        // the message goes first, because once you're out you can no longer post in the group
        leaveMsg = await groupRef(gid).collection('messages').add({
            uid: me.uid,
            username: me.username,
            text: `${me.username} didn't want to be apart of the fun.`,
            reactions: {},
            system: true,
            createdAt: serverTime(),
        });
        quietDrop.add(gid);                       // no "you were removed" pop-up for our own exit
        const batch = db.batch();
        batch.delete(groupRef(gid).collection('members').doc(me.uid));
        batch.delete(db.collection('users').doc(me.uid).collection('groups').doc(gid));
        await batch.commit();
    } catch (err) {
        quietDrop.delete(gid);
        if (leaveMsg) leaveMsg.delete().catch(() => {});   // didn't work, so take the message back
        notice('Could not leave: ' + (err.code === 'permission-denied'
            ? 'make sure the new rules are published in Firebase.' : err.message));
    }
}

$('send-form').onsubmit = async (e) => {
    e.preventDefault();
    if (!activeGid || uploading) return;
    const gid = activeGid;
    const text = $('text').value.trim();
    const image = pendingImage;
    const file = pendingFile;
    if (!text && !image && !file) return;
    clearTyping();

    if (text.startsWith('/') && !image && !file) {
        $('text').value = '';
        await runCommand(text);
        return;
    }

    // a file is uploaded first (it can take a moment), then the message that points to it
    let fileMeta = null;
    if (file) {
        uploading = true;
        try {
            fileMeta = await uploadFile(gid, file, (i, n) => {
                $('pending-file-name').textContent = file.name + ' — uploading ' + i + '/' + n + '…';
            });
        } catch (err) {
            alert(err.code === 'permission-denied'
                ? 'Could not upload. Make sure the new rules are published in Firebase.'
                : 'Could not upload the file: ' + err.message);
        } finally {
            uploading = false;
        }
        if (!fileMeta) { setPendingFile(file); return; }
        clearPendingFile();
    }

    const reply = replyingTo;
    $('text').value = '';
    clearPending();
    clearReply();

    const msg = {
        uid: me.uid,
        username: me.username,
        text,
        reactions: {},
        createdAt: serverTime(),
    };
    if (image) msg.image = image;
    if (reply) msg.replyTo = reply;
    if (fileMeta) msg.file = fileMeta;

    try {
        await groupRef(gid).collection('messages').add(msg);
        const list = $('messages');
        list.scrollTop = list.scrollHeight;
    } catch (err) {
        $('text').value = text;                 // put it back so nothing is lost
        if (reply) startReply(reply);
        if (fileMeta) { deleteChunks(gid, fileMeta); setPendingFile(file); }
        if (image) setPending(image);
        alert('Could not send: ' + err.message);
    }
};

// ---------- Logout (Edit Profile window, or the welcome page) ----------
async function doLogout() {
    $('profile-modal').hidden = true;
    $('user-modal').hidden = true;
    viewingUid = null;
    $('settings-modal').hidden = true;
    $('manage-modal').hidden = true;
    $('group-modal').hidden = true;
    $('join-modal').hidden = true;
    $('friend-modal').hidden = true;
    closeEditors();
    clearTyping();
    stopTypingListener();
    if (stopMyGroups) stopMyGroups();
    if (stopDms) stopDms();
    Object.values(dmNotifUnsubs).forEach((stop) => stop());
    dmNotifUnsubs = {};
    stopDms = null;
    Object.values(groupUnsubs).forEach((stop) => stop());
    Object.values(notifUnsubs).forEach((stop) => stop());
    notifUnsubs = {};
    if (stopMessages) stopMessages();
    if (stopMembers) stopMembers();
    if (stopUsers) stopUsers();
    stopMyGroups = stopMessages = stopMembers = stopUsers = null;
    groupUnsubs = {};
    clearInterval(beatTimer);
    clearInterval(tickTimer);
    lsSet('twofaOk', '');                    // next login has to do 2-step again
    await auth.signOut();
    me = null;
    usersById = {};
    groups = {};
    dms = {};
    dmsReady = false;
    pendingDm = null;
    unreadDms.clear();
    myAdds.clear();
    quietDm.clear();
    leaveFriends();
    $('friends-list').innerHTML = '';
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
    resetAuthScreen();
}
$('pf-logout').onclick = doLogout;

// ---------- Auto-login if a session already exists ----------
const stopAuthWatch = auth.onAuthStateChanged((user) => {
    stopAuthWatch();                 // only look at the initial state
    if (auth.isSignInWithEmailLink(location.href)) { finishEmailLinkSignIn(); return; }   // opened from the 2-step email
    if (user) enterChat().catch(() => {});
});