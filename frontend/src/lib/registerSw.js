export function registerServiceWorker() {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) {
    return Promise.resolve(null)
  }

  const register = () =>
    navigator.serviceWorker
      .register('/sw.js', { scope: '/' })
      .catch(() => null)

  if (document.readyState === 'complete') {
    return register()
  }

  return new Promise((resolve) => {
    window.addEventListener(
      'load',
      () => {
        resolve(register())
      },
      { once: true },
    )
  })
}
