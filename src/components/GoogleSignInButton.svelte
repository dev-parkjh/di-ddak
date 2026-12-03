<script lang="ts">
  import logo from '../assets/google-g.png';

  let { disabled = false, pending = false, onclick }: {
    disabled?: boolean;
    pending?: boolean;
    onclick: () => void;
  } = $props();
</script>

<button type="button" disabled={disabled || pending} {onclick}>
  <img src={logo} width="18" height="18" alt="" />
  {pending ? 'Google 연결 중…' : 'Google로 로그인'}
</button>

<style>
  button {
    display: inline-flex; min-height: 40px; align-items: center; justify-content: center; gap: 10px;
    padding: 0 12px; border: 1px solid #747775; border-radius: 5px;
    background: #fff; color: #1f1f1f; font-weight: 550;
  }
  button:hover:not(:disabled) { background: #f2f2f2; }
  img { object-fit: contain; }
</style>
