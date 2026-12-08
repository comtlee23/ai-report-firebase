// 메인 페이지: 구글 로그인, 로그인한 뒤에만 학생 활동·교사 모니터링 버튼을 보여 준다.
import { signInWithPopup, signOut, onAuthStateChanged } from 'firebase/auth';
import { auth, provider, isAdmin, isAllowedUser, ALLOWED_DOMAIN } from './firebaseConfig.js';
import { h, add, errText } from './common.js';

const card = document.getElementById('card');
let message = '';

const GOOGLE_ICON = '<svg width="20" height="20" viewBox="0 0 48 48" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9 3.6l6.7-6.7C35.6 2.5 30.2 0 24 0 14.6 0 6.6 5.4 2.7 13.3l7.8 6C12.4 13.4 17.7 9.5 24 9.5z"/><path fill="#4285F4" d="M46.1 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.4c-.5 2.9-2.2 5.3-4.6 6.9l7.4 5.7c4.3-4 6.9-9.9 6.9-17.1z"/><path fill="#FBBC05" d="M10.5 28.7c-.5-1.4-.8-3-.8-4.7s.3-3.2.8-4.7l-7.8-6C1 16.6 0 20.2 0 24s1 7.4 2.7 10.7l7.8-6z"/><path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.4-5.7c-2.1 1.4-4.8 2.3-8.5 2.3-6.3 0-11.6-3.9-13.5-9.3l-7.8 6C6.6 42.6 14.6 48 24 48z"/></svg>';

function render(user) {
  card.textContent = '';
  if (message) add(card, h('div', { class: 'notice warn', text: message }));
  if (!user) {
    const btn = h('button', { class: 'btn pri big google', type: 'button' });
    btn.innerHTML = GOOGLE_ICON;
    add(btn, h('span', { text: '학교 구글 계정으로 로그인' }));
    btn.addEventListener('click', async () => {
      message = ''; btn.disabled = true;
      try { await signInWithPopup(auth, provider); }
      catch (e) { message = errText(e); render(null); }
    });
    add(card, btn);
    if (ALLOWED_DOMAIN) add(card, h('span', { class: 'summary', text: `@${ALLOWED_DOMAIN} 계정만 쓸 수 있어요.` }));
    return;
  }
  add(card, h('div', { class: 'me' },
    user.photoURL && h('img', { src: user.photoURL, alt: '', referrerpolicy: 'no-referrer' }),
    h('div', null, h('b', { text: user.displayName || '이름 없음' }), h('span', { text: user.email }))));
  add(card, h('a', { class: 'btn pri big', href: 'student.html', text: '보고서 작성하기' }));
  if (isAdmin(user)) add(card, h('a', { class: 'btn big', href: 'teacherMonitor.html', text: '교사 모니터링' }));
  add(card, h('button', { class: 'small-link', type: 'button', text: '다른 계정으로 로그인', onclick: () => signOut(auth) }));
}

onAuthStateChanged(auth, async (user) => {
  if (user && !isAllowedUser(user)) {
    message = `${user.email} 계정은 쓸 수 없어요. 학교 계정(@${ALLOWED_DOMAIN})으로 다시 로그인해 주세요.`;
    await signOut(auth);
    return;
  }
  render(user);
});
