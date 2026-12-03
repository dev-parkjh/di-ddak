<script lang="ts">
  import { initializeApp } from 'firebase/app';
  import { browserPopupRedirectResolver, GoogleAuthProvider, inMemoryPersistence, initializeAuth, signInWithPopup } from 'firebase/auth';
  import { Layers2 } from '@lucide/svelte';
  import { readCloudConfig } from '../shared/firebase-config.mjs';
  import { desktopLoginCallback, sealGoogleCredential, type parseDesktopLogin } from '../shared/google-desktop-link.mjs';
  import GoogleSignInButton from './components/GoogleSignInButton.svelte';

  let { login }: { login: NonNullable<ReturnType<typeof parseDesktopLogin>> | null } = $props();
  const config = readCloudConfig(import.meta.env.VITE_FIREBASE_CONFIG);
  let pending = $state(false);
  let error = $state('');
  let returnUrl = $state('');

  async function connect() {
    if (!config || !login || pending) return;
    const request = login;
    pending = true;
    error = '';
    try {
      const app = initializeApp(config, 'di-ddak-desktop-login');
      const auth = initializeAuth(app, { persistence: inMemoryPersistence, popupRedirectResolver: browserPopupRedirectResolver });
      const provider = new GoogleAuthProvider();
      provider.setCustomParameters({ prompt: 'select_account' });
      const result = await signInWithPopup(auth, provider);
      const credential = GoogleAuthProvider.credentialFromResult(result);
      const token = credential?.idToken ? { idToken: credential.idToken } : { accessToken: credential?.accessToken };
      if (!token.idToken && !token.accessToken) throw new Error('Google 인증 정보를 읽지 못했습니다. 다시 로그인해 주세요.');
      const callback = desktopLoginCallback(request);
      callback.hash = await sealGoogleCredential(request, token);
      returnUrl = callback.href;
      window.location.replace(returnUrl);
    } catch (value) {
      const code = (value as { code?: string } | null)?.code;
      if (code === 'auth/popup-blocked') error = '팝업을 허용한 뒤 Google 로그인을 다시 시도해 주세요.';
      else if (code === 'auth/unauthorized-domain') error = '이 사이트 주소를 Firebase의 승인된 도메인에 추가해 주세요.';
      else if (code !== 'auth/popup-closed-by-user') error = 'Google 로그인에 연결하지 못했습니다. 다시 시도해 주세요.';
    } finally {
      pending = false;
    }
  }
</script>

<svelte:head><title>디딱 데스크톱 로그인</title></svelte:head>

<main class="login-page">
  <section class="panel login-panel" aria-labelledby="login-title">
    <span class="brand-icon"><Layers2 size={20} aria-hidden="true" /></span>
    <h1 id="login-title">디딱 데스크톱 로그인</h1>
    {#if !login}
      <p>디딱 앱에서 Google 로그인을 다시 시작해 주세요.</p>
    {:else if !config}
      <p>이 사이트의 Google 백업을 사용하려면 Firebase 설정이 필요합니다.</p>
    {:else if returnUrl}
      <p role="status">Google 인증 정보를 앱으로 전달하고 있습니다.</p>
      <a class="button outline" href={returnUrl}>디딱 앱으로 돌아가기</a>
    {:else}
      <p>카드풀을 백업할 Google 계정을 선택하세요.</p>
      <GoogleSignInButton {pending} onclick={connect} />
      {#if error}<p class="login-error" role="alert">{error}</p>{/if}
    {/if}
  </section>
</main>

<style>
  .login-page { display: grid; place-items: center; min-height: 100dvh; padding: 20px; }
  .login-panel { width: min(100%, 420px); padding: clamp(20px, 6vw, 32px); }
  h1 { margin-top: 15px; font-size: 24px; line-height: 1.25; letter-spacing: -.025em; }
  p { margin: 8px 0 18px; color: var(--muted); line-height: 1.55; }
  .login-error { margin-bottom: 0; color: var(--danger); }
</style>
