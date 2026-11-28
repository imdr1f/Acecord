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