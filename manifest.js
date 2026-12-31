// Which manifest the page has. Without a place to start, Add to Home Screen on iPhone keeps the whole address, and the app opens with the invite its
// person came with. Chrome does not install what does not say where it starts: that is why there are two. The page has none written in it, because
// iPhone keeps the first one it sees.
{
  const phone = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  document.head.append(Object.assign(document.createElement('link'), { rel: 'manifest', href: phone ? '/iphone.webmanifest' : '/manifest.webmanifest' }));
}
