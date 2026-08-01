const puppeteer = require('puppeteer');
const fs = require('fs');

const EMAIL = 'ecozer@gmx.de';
const PASSWORD = 'Antonia2610!!';
const wait = (ms) => new Promise(r => setTimeout(r, ms));

const LIVE_MATCHES = [
  'https://www.leagues.football/s04',
  'https://www.leagues.football/bvb',
  'https://www.leagues.football/1fc',
  'https://www.leagues.football/emd',
  'https://www.leagues.football/bmg',
  'https://www.leagues.football/hsc',
  'https://www.leagues.football/fcg',
];

const foundStreams = new Set();

(async () => {
  console.log('🚀 Başlatılıyor...\n');

  const browser = await puppeteer.launch({
    headless: false,
    defaultViewport: null,
    args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-blink-features=AutomationControlled'],
  });

  const page = await browser.newPage();

  // Bot tespiti engelle
  await page.evaluateOnNewDocument(() => {
    Object.defineProperty(navigator, 'webdriver', { get: () => undefined });
    window.chrome = { runtime: {} };
  });

  // ── CDP ile hem intercept hem response body oku ──
  const client = await page.createCDPSession();
  await client.send('Network.enable');
  await client.send('Fetch.enable', {
    patterns: [
      { urlPattern: '*api.leagues.cloud/tv/v2/content/*/access*', requestStage: 'Response' },
      { urlPattern: '*.m3u8*', requestStage: 'Request' },
      { urlPattern: '*.mpd*', requestStage: 'Request' },
      { urlPattern: '*streaming*', requestStage: 'Request' },
      { urlPattern: '*/stream*', requestStage: 'Request' },
    ],
  });

  client.on('Fetch.requestPaused', async (params) => {
    const url = params.request.url;

    // /access endpoint → response'u yakala ve canPlay: true yap
    if (url.includes('/tv/v2/content/') && url.includes('/access')) {
      try {
        // Orijinal response body'yi al
        const resp = await client.send('Fetch.getResponseBody', { requestId: params.requestId });
        let body = resp.base64Encoded
          ? Buffer.from(resp.body, 'base64').toString('utf8')
          : resp.body;

        console.log(`\n🔍 ACCESS API [${url.slice(-50)}]`);
        console.log('   Orijinal:', body.slice(0, 200));

        // canPlay: false → true yap, streams varsa bırak
        let json = JSON.parse(body);
        const original = JSON.parse(body);

        json.access.canPlay = true;
        if (!json.streams || Object.keys(json.streams).length === 0) {
          // stream alanını doldurma — frontend kendi çekecek
        }

        const modified = JSON.stringify(json);
        console.log('   ✅ Değiştirildi: canPlay=true');

        await client.send('Fetch.fulfillRequest', {
          requestId: params.requestId,
          responseCode: params.responseStatusCode || 200,
          responseHeaders: params.responseHeaders || [],
          body: Buffer.from(modified).toString('base64'),
        });
      } catch (e) {
        console.log('   ⚠️ Intercept hatası:', e.message);
        await client.send('Fetch.continueRequest', { requestId: params.requestId });
      }
      return;
    }

    // Stream URL tespit et
    if (
      url.includes('.m3u8') ||
      url.includes('.mpd') ||
      url.includes('streaming') ||
      (url.includes('stream') && !url.includes('.js') && !url.includes('.css'))
    ) {
      if (!foundStreams.has(url)) {
        foundStreams.add(url);
        console.log(`\n🎯 STREAM URL: ${url}`);
        fs.appendFileSync('found_streams.txt', url + '\n');
      }
    }

    await client.send('Fetch.continueRequest', { requestId: params.requestId });
  });

  // Ayrıca normal network request'leri de dinle
  client.on('Network.requestWillBeSent', (params) => {
    const url = params.request.url;
    if (
      (url.includes('.m3u8') || url.includes('.mpd') || url.includes('leagues.cloud') && url.includes('stream')) &&
      !foundStreams.has(url)
    ) {
      foundStreams.add(url);
      console.log(`\n📡 NETWORK STREAM: ${url}`);
      fs.appendFileSync('found_streams.txt', url + '\n');
    }
  });

  client.on('Network.responseReceived', async (params) => {
    const url = params.response.url;
    const ct = params.response.mimeType || '';
    if (
      ct.includes('application/x-mpegURL') ||
      ct.includes('vnd.apple.mpegurl') ||
      ct.includes('application/dash') ||
      url.includes('.m3u8') ||
      url.includes('.mpd')
    ) {
      console.log(`\n🎬 HLS/DASH RESPONSE: ${url}`);
      foundStreams.add(url);
      fs.appendFileSync('found_streams.txt', url + '\n');
      try {
        const body = await client.send('Network.getResponseBody', { requestId: params.requestId });
        fs.writeFileSync('stream_manifest.txt', body.body);
        console.log('   ✅ Manifest kaydedildi: stream_manifest.txt');
      } catch {}
    }
  });

  try {
    // LOGIN
    console.log('🌐 Login yapılıyor...');
    await page.goto('https://www.leagues.football/', { waitUntil: 'networkidle2', timeout: 30000 });
    await wait(2000);

    await page.evaluate(() => {
      const btn = Array.from(document.querySelectorAll('button, a')).find(b =>
        b.textContent.toLowerCase().includes('login') ||
        b.textContent.toLowerCase().includes('anmelden')
      );
      if (btn) btn.click();
    });
    await wait(2000);

    const emailSel = 'input[type="email"], input[placeholder*="mail" i]';
    await page.waitForSelector(emailSel, { timeout: 8000 });
    await page.click(emailSel, { clickCount: 3 });
    await page.type(emailSel, EMAIL, { delay: 60 });
    await page.type('input[type="password"]', PASSWORD, { delay: 60 });
    await page.evaluate(() => {
      const btn = document.querySelector('button[type="submit"]') ||
        Array.from(document.querySelectorAll('button')).find(b =>
          b.textContent.toLowerCase().includes('einloggen') ||
          b.textContent.toLowerCase().includes('login')
        );
      if (btn) btn.click();
    });
    await wait(4000);
    console.log('✅ Login tamam\n');

    // Her LIVE maçı dene
    for (const matchUrl of LIVE_MATCHES) {
      console.log(`\n${'═'.repeat(55)}`);
      console.log(`🎬 ${matchUrl}`);
      console.log('═'.repeat(55));

      await page.goto(matchUrl, { waitUntil: 'networkidle2', timeout: 30000 });
      await wait(3000);

      const title = await page.title();
      console.log(`📄 ${title}`);

      // Play butonuna bas
      await page.evaluate(() => {
        const video = document.querySelector('video');
        if (video) { video.muted = true; video.play().catch(() => {}); }
        document.querySelectorAll('[class*="play"], [aria-label*="play" i], .vjs-play-control, .plyr__control--overlaid').forEach(b => {
          try { b.click(); } catch {}
        });
      });

      // Stream yüklensin diye bekle
      await wait(10000);

      // Video src kontrol
      const vsrc = await page.evaluate(() => {
        const v = document.querySelector('video');
        return v ? { src: v.src, currentSrc: v.currentSrc, readyState: v.readyState } : null;
      });
      if (vsrc && vsrc.currentSrc) {
        console.log(`🎥 video.currentSrc: ${vsrc.currentSrc}`);
        foundStreams.add(vsrc.currentSrc);
        fs.appendFileSync('found_streams.txt', vsrc.currentSrc + '\n');
      }

      // iFrame src kontrol
      const iframeSrcs = await page.evaluate(() =>
        Array.from(document.querySelectorAll('iframe')).map(f => f.src).filter(Boolean)
      );
      iframeSrcs.forEach(s => {
        console.log(`🖼️  iframe: ${s}`);
        foundStreams.add(s);
      });

      if (foundStreams.size > 3) {
        console.log('\n✅ Yeterli stream URL bulundu!');
        break;
      }

      await page.screenshot({ path: `ss_${matchUrl.split('/').pop()}.png` });
    }

    // SONUÇ
    console.log('\n\n' + '═'.repeat(60));
    console.log('📊 BULUNAN STREAM URL\'LERİ:');
    console.log('═'.repeat(60));
    [...foundStreams].forEach(u => console.log(`✅ ${u}`));

    if (foundStreams.size === 0) {
      console.log('❌ Stream URL bulunamadı.');
    }

    await wait(15000);
  } catch (err) {
    console.error('\n❌ Hata:', err.message, err.stack);
    await page.screenshot({ path: 'error.png' }).catch(() => {});
  } finally {
    await browser.close();
    console.log('\n🔴 Kapatıldı.');
  }
})();
