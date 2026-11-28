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