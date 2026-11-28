// Import the functions you need from the SDKs you need
import { initializeApp } from "firebase/app";
import { getAnalytics } from "firebase/analytics";
// TODO: Add SDKs for Firebase products that you want to use
// https://firebase.google.com/docs/web/setup#available-libraries

// Your web app's Firebase configuration
// For Firebase JS SDK v7.20.0 and later, measurementId is optional
const firebaseConfig = {
    apiKey: "AIzaSyAR0Bf3VxU1FqiWw92thiANTXQUaJXOcXM",
    authDomain: "acecord-a4a9d.firebaseapp.com",
    projectId: "acecord-a4a9d",
    storageBucket: "acecord-a4a9d.firebasestorage.app",
    messagingSenderId: "814733611243",
    appId: "1:814733611243:web:fa524577c7973180e12eae",
    measurementId: "G-J7RVPX0VBL"
};

// Initialize Firebase
const app = initializeApp(firebaseConfig);
const analytics = getAnalytics(app);

const $ = (id) => document.getElementById(id);
let mode = 'login';
let me = null;                 // { uid, username, userNumber }
let stopListening = null;

// Firebase logs in with email, so the username is turned into a fake email behind the scenes.
// No email is ever sent. (Keep this domain the same as in firestore.rules.)
const toEmail = (u) => `${u.toLowerCase()}@chatroom.app`;

// ---------- Login / signup UI ----------
function setMode(m) {
    mode = m;
    $('tab-login').classList.toggle('active', m === 'login');
    $('tab-signup').classList.toggle('active', m === 'signup');
    $('key').hidden = m !== 'signup';
    $('key').required = m === 'signup';
    $('auth-submit').textContent = m === 'login' ? 'Log in' : 'Create account';
    $('password').autocomplete = m === 'login' ? 'current-password' : 'new-password';
    $('auth-msg').textContent = '';
}
$('tab-login').onclick = () => setMode('login');
$('tab-signup').onclick = () => setMode('signup');

$('auth-form').onsubmit = async (e) => {
    e.preventDefault();
    const msg = $('auth-msg');
    msg.textContent = '';
    const username = $('username').value.trim().toLowerCase();
    const password = $('password').value;

    if (!/^[a-z0-9_]{3,20}$/.test(username)) {
        msg.textContent = 'Username: 3-20 characters, letters, numbers and _ only.';
        return;
    }
    $('auth-submit').disabled = true;
    try {
        if (mode === 'signup') await signUp(username, password, $('key').value.trim());
        else await logIn(username, password);
        await enterChat();
    } catch (err) {
        msg.textContent = err.message || 'Something went wrong.';
    } finally {
        $('auth-submit').disabled = false;
    }
};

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