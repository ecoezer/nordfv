# nordfv — Leagues.football Stream URL Finder 🎬

Puppeteer kullanarak `leagues.football` platformundaki canlı maç stream URL'lerini otomatik olarak bulan araç.

---

## 🔍 Problem

`leagues.football`, canlı maç yayınlarını HLS (`.m3u8`) formatında sunmaktadır. Ancak stream URL'leri doğrudan HTML kaynağında görünmez; şifreli bir API sistemi üzerinden, kullanıcı oturumu ve abonelik kontrolü yapıldıktan sonra dinamik olarak yüklenmektedir.

### Neden stream URL görünmüyordu?

Site şu akışı kullanır:

```
Kullanıcı maç sayfasını açar
      ↓
Frontend, API'ye canPlay kontrolü gönderir:
GET https://api.leagues.cloud/tv/v2/content/{ID}/access
      ↓
API, kullanıcının aboneliğini kontrol eder
      ↓
{ "canPlay": false/true, "streams": {...} }
      ↓
canPlay = true → HLS stream URL yüklenir
canPlay = false → "streamDenied" ekranı gösterilir
```

---

## 🛠️ Kullanılan Yöntemler

### 1. Puppeteer ile Otomatik Login
Headless olmayan (görünür) modda Chromium açılır. E-posta ve şifre form alanlarına otomatik yazılır, submit tetiklenir.

### 2. CDP (Chrome DevTools Protocol) ile Network İzleme
`Network.enable` ve `Fetch.enable` ile tüm HTTP istekleri ve yanıtları dinlenir. Bu sayede JavaScript tarafından yapılan `fetch()` / XHR çağrıları da yakalanır.

### 3. `/access` API Response Intercept
CDP'nin `Fetch.enable` özelliği ile `*/tv/v2/content/*/access` endpoint'ine gelen **response body** yakalanır ve şu dönüşüm yapılır:

```json
// Orijinal API yanıtı
{ "access": { "canPlay": false, "streams": {} } }

// Intercept ile değiştirilen yanıt
{ "access": { "canPlay": true, "streams": {} } }
```

Bu değişikliği gören Vue.js frontend, stream URL'yi yüklemeye başlar.

### 4. HLS Manifest Yakalama
Frontend stream URL'yi `<video>` elementine bağladığında, CDN'e şu endpoint çağrısı gider:

```
https://eco.live.streaming.leagues.cloud/{takim-slug}/stream.m3u8
```

Bu istek CDP `Network.requestWillBeSent` event'i ile yakalanır.

---

## 🎯 Bulunan Stream URL Pattern'i

```
# SD (varsayılan kalite)
https://eco.live.streaming.leagues.cloud/{takim-slug}/stream.m3u8

# HD kalite
https://eco.live.streaming.leagues.cloud/{takim-slug}/hd/stream.m3u8

# Bireysel TS segment'leri (HLS chunk'ları)
https://eco.live.streaming.leagues.cloud/{takim-slug}/hd/{timestamp}-{index}.ts
```

### Örnek — Schalke 04 U23 Canlı Maçı:
```
https://eco.live.streaming.leagues.cloud/fcschalke04u23/stream.m3u8
https://eco.live.streaming.leagues.cloud/fcschalke04u23/hd/stream.m3u8
```

---

## 🔑 API Keşifleri

### Auth & Profil
```
GET https://api.leagues.cloud/profiles/auth/v1/login
GET https://api.leagues.cloud/profiles/my
GET https://api.leagues.cloud/profiles/subscriptions/v2/my
```

### Content Access (stream izni kontrolü)
```
GET https://api.leagues.cloud/tv/v2/content/{content-id}/access
```
Response:
```json
{
  "access": {
    "canPlay": true,
    "canPurchase": false,
    "purchaseUrl": null,
    "guestStreamMode": "None"
  },
  "streams": {}
}
```

### Sponsoring
```
GET https://api.leagues.cloud/api/sponsoring/teams/{team-id}/benefactors
```

### CDN Base URL'leri
```
https://eco.live.streaming.leagues.cloud/   → Canlı yayın
https://eco.vod.streaming.leagues.cloud/    → VOD (kayıtlı maç)
https://cdn.leagues.network/               → Statik içerik (logo, rozet)
```

---

## 📁 Dosya Yapısı

```
nordfv/
├── find-stream.js      # Ana script
├── package.json
├── README.md
└── .gitignore
```

---

## 🚀 Kurulum & Kullanım

```bash
# Bağımlılıkları yükle
npm install

# Script'i çalıştır
node find-stream.js
```

### Gereksinimler
- Node.js 18+
- `puppeteer` paketi (Chromium dahil)

### Yapılandırma
`find-stream.js` içindeki üst kısımda kimlik bilgilerini ayarlayın:

```javascript
const EMAIL = 'your@email.com';
const PASSWORD = 'yourpassword';
```

---

## 📺 Stream'i Oynatmak

Bulunan `.m3u8` URL'sini herhangi bir HLS uyumlu oynatıcıya verin:

```bash
# VLC ile
vlc "https://eco.live.streaming.leagues.cloud/fcschalke04u23/hd/stream.m3u8"

# mpv ile
mpv "https://eco.live.streaming.leagues.cloud/fcschalke04u23/hd/stream.m3u8"

# ffmpeg ile kaydet
ffmpeg -i "https://eco.live.streaming.leagues.cloud/fcschalke04u23/hd/stream.m3u8" -c copy output.mp4
```

---

## 🔄 Teknik Akış Diyagramı

```
[Puppeteer Başlat]
      ↓
[leagues.football/ → Login Form]
      ↓
[Email + Şifre Gir → Submit]
      ↓
[CDP Fetch Interceptor Aktif]
      ↓
[Maç Sayfasına Git (ör: /s04)]
      ↓
[/access API isteği yakalandı]
      ↓
[Response body: canPlay=false → true değiştir]
      ↓
[Frontend stream URL'yi yükler]
      ↓
[CDP: stream.m3u8 request yakalandı 🎯]
```

---

## 📦 Bağımlılıklar

| Paket | Versiyon | Açıklama |
|-------|----------|----------|
| puppeteer | latest | Headless Chrome otomasyonu + CDP |

---

## ⚠️ Not

Bu araç yalnızca eğitim ve araştırma amaçlıdır. Kullanılan hesabın geçerli bir aboneliği olmalıdır.
