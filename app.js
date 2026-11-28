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
// No email is ever sent. (Keep this domain the same as in firestore.rules.)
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

    $('who').textContent = `${me.username}  (user ID: ${me.userNumber})`;
    $('auth-screen').hidden = true;
    $('chat-screen').hidden = false;

    if (stopListening) stopListening();
    stopListening = db.collection('messages')
        .orderBy('createdAt', 'desc').limit(200)
        .onSnapshot((snapshot) => {
            const list = $('messages');
            const atBottom = list.scrollHeight - list.scrollTop - list.clientHeight < 80;
            list.innerHTML = '';
            const docs = snapshot.docs.slice().reverse();
            docs.forEach((d) => addMessage(d.data({ serverTimestamps: 'estimate' })));
            if (atBottom) list.scrollTop = list.scrollHeight;
        }, (err) => console.error('Listen failed:', err));
}

function addMessage(m) {
    const box = document.createElement('div');
    box.className = 'message' + (m.uid === me.uid ? ' mine' : '');

    const name = document.createElement('span');
    name.className = 'name';
    name.textContent = m.username;

    const time = document.createElement('span');
    time.className = 'time';
    time.textContent = m.createdAt
        ? m.createdAt.toDate().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
        : '';

    const body = document.createElement('div');
    body.className = 'body';
    body.textContent = m.text;        // textContent = safe from HTML injection

    const head = document.createElement('div');
    head.append(name, time);
    box.append(head, body);
    $('messages').append(box);
}

$('send-form').onsubmit = async (e) => {
    e.preventDefault();
    const text = $('text').value.trim();
    if (!text) return;
    $('text').value = '';
    try {
        await db.collection('messages').add({
            uid: me.uid,
            username: me.username,
            text,
            createdAt: firebase.firestore.FieldValue.serverTimestamp(),
        });
        const list = $('messages');
        list.scrollTop = list.scrollHeight;
    } catch (err) {
        alert('Could not send: ' + err.message);
    }
};

$('logout').onclick = async () => {
    if (stopListening) stopListening();
    stopListening = null;
    await auth.signOut();
    me = null;
    $('chat-screen').hidden = true;
    $('auth-screen').hidden = false;
    $('password').value = '';
};

// ---------- Auto-login if a session already exists ----------
const stopAuthWatch = auth.onAuthStateChanged((user) => {
    stopAuthWatch();                 // only look at the initial state
    if (user) enterChat().catch(() => {});
});