WEB SİTESİ PLANI (Vercel, ücretsiz Hobby plan, hesabım var)

AMAÇ
Jüri ve Stellar ekibi tek linkle şunları görsün: ne yaptığımızı, canlı çalıştığını ve zincir üstü kanıtları. Ayrı bir site yok; tek proje, tek deploy:
- /      → tanıtım sayfası
- /app   → çalışan panel
- /proof → zincir üstü kanıtlar

TEKNİK
- Mevcut app/ (Vite + React + TS) içinde React Router ile 3 route. Statik build, sunucu yok; panel doğrudan Stellar testnet RPC ile konuşuyor.
- Vercel ↔ GitHub entegrasyonu: Root Directory = app (güncel: repo kökü, bkz. Ekler), Build = npm run build, Output = dist. main'e her push otomatik deploy, PR'lar preview linki alır.
- Adres: ücretsiz vercel.app alt alan adı, örneğin halyard-stellar.vercel.app (müsait olanı seç). Domain satın alma yok.
- vercel.json:
  - SPA rewrite: tüm route'lar index.html'e gitsin.
  - Güvenlik header'ları: Content-Security-Policy (sadece kendi origin'imiz + Stellar testnet RPC ve Horizon), X-Content-Type-Options, Referrer-Policy, Permissions-Policy, frame-ancestors 'none'.
- Ortam değişkenleri sadece public değerler: RPC URL, network passphrase, kontrat ID'leri. Secret yok. VITE_ önekli her şeyin tarayıcıda görüneceğini unutma.
- Analytics veya izleme script'i yok.

TANITIM SAYFASI (/) — kaliteli ama tek ekran + birkaç bölüm
1. Hero:
   - Başlık: "Give your AI agent a budget, not your keys."
   - Alt başlık: Stellar'da ML-DSA (post-quantum) ile korunan kasa ve limitli agent yetkisi.
   - Butonlar: "Try the live demo" → /app ve "See on-chain proof" → /proof.
   - Belirgin bir "Testnet" rozeti.
2. Problem, 3 kısa kart:
   - Agent'a anahtar vermek = tüm bakiyeyi vermek.
   - Ed25519 kuantuma açık: NIST IR 8547 (final, Ekim 2026), 2030'dan sonra deprecated, 2035'ten sonra disallowed. Kaynak linkli.
   - Çalınan anahtar sınırsız zarar demek.
3. Nasıl çalışır, 3 adım ve basit diyagram: Kasa (ML-DSA sahip) → Limitli yetki (bütçe + izinli alıcılar) → Tek imzayla iptal.
4. Canlı durum: Testnet'ten anlık okunan kasa bakiyesi, agent'ın kalan bütçesi, son işlemler. Statik değil, gerçek veri.
5. Demo videosu: YouTube unlisted embed, 2–3 dakika.
6. Teknik bölüm: Protocol 30 (CAP-87), OpenZeppelin smart account, ML-DSA-65 verifier, policy'ler. Kontrat ID'leri, stellar.expert testnet linkleriyle.
7. Dürüstlük bölümü:
   - "Testnet only. Not audited. Not for real funds."
   - Agent anahtarı Ed25519'dur ve kuantuma açıktır; Halyard'ın amacı bu durumda kaybı limitle sınırlamaktır.
   - Denetlenmemiş bağımlılıklar (Starseal, Smart Account Kit vs.) açıkça listelenir.
8. Footer: GitHub repo linki, MIT lisansı, "Built for Stellar Hacks: Full Orbit", kullanılan açık kaynak projelere atıf.

KANIT SAYFASI (/proof)
Demo senaryosunun 7 adımı tablo halinde: adım, beklenen sonuç (✅/❌), tx hash (stellar.expert linki), açıklama. Bu sayfa jüri için en önemlisi; her satır tıklanıp zincirde doğrulanabilmeli.

TASARIM KALİTESİ
- Sade, koyu temalı, güven veren bir güvenlik ürünü görünümü. Şablon gibi durmasın. Tek vurgu rengi.
- Fontlar self-host edilecek (@fontsource ile, OFL lisanslı, ör. Inter + JetBrains Mono). Google Fonts CDN yok.
- İkonlar: lucide (ISC lisansı). Gerçek marka logosu yok; Stellar ve OZ sadece metinle anılacak.
- Responsive: mobil + masaüstü. Erişilebilirlik: kontrast, klavyeyle gezinme, alt metinler.
- Open Graph görseli ve meta: link paylaşıldığında X ve Telegram'da düzgün önizleme. Favicon.
- Performans: Lighthouse'ta Performance ve Accessibility 90+ hedefi. Görseller optimize edilmiş.
- Asset lisansları README'ye ve THIRD_PARTY_NOTICES.md'ye yazılacak.

ZAMANLAMA
- Panel (/app) önce, 9–12. günler.
- Tanıtım ve /proof 13. gün, en fazla 1–2 prompt. Puanı çalışan panel getiriyor, tanıtım vitrin.
- README'nin en üstünde canlı site linki olacak. DoraHacks gönderiminde de "Demo link" alanına bu link yazılacak.

KONTROL (deploy sonrası)
- Siteyi gizli pencerede ve mobilde aç.
- Konsolda hata olmasın.
- /proof'taki her link doğru tx'i açsın.
- Network sekmesinde secret veya beklenmeyen bir istek olmasın.

---

## Ekler

Gün 4 taslağından korunan notlar (İngilizce, olduğu gibi). Ana metinle çelişen yerde bu notlar günceldir.

### Additions (owner's day-4 brief)

1. **Testnet reset risk.** The proof archive stays in `docs/proof/`. If live data cannot be fetched (RPC down,
   testnet reset, shared contracts missing), the page shows "testnet data cannot be reached" with the reason and a
   pointer to the archive; it never stays blank.
2. **CSP.** `connect-src` lists the testnet RPC, Horizon and Friendbot. When the video is added, `frame-src` gets
   `https://www.youtube-nocookie.com`. Test every CSP change on a Vercel preview deploy first (`vite preview`
   serves the same headers locally).
3. **Code splitting.** `/app` is lazy-loaded so the landing page stays light (separate chunk).
4. **Freeze.** No push to `main` after the deadline (29 December 2026, 23:00 Europe/Istanbul).
5. **CAP number.** The CAP number for ML-DSA in Soroban is checked against the CAP text before it is written on
   the site.
6. **Honesty section.** Lists only the dependencies that are really used (check `package.json` and the build).
7. **Vercel ↔ GitHub.** The owner connects Vercel to the GitHub repository once, personally. No token is shared.
   The Vercel root directory is the repository root, not `app/`, because the panel imports `packages/client` from
   outside `app/` and the npm workspace installs `node_modules` at the root.

### Config

IDs, the wasm hash, URLs and the passphrase live in the public `config/testnet.json` (generated from the reference
run by `npm run config:gen`); `VITE_` variables are optional overrides only, so Vercel needs no environment
variables. Nothing secret.

### Panel decisions (day 4, as built)

- Client: our own `packages/client`. Smart Account Kit is not used (ML-DSA signer compatibility not verified, extra
  unaudited dependency).
- Fee payer: a temporary testnet G account generated in the browser and funded by Friendbot.
- The ML-DSA key lives in memory only. Encrypted backup with WebCrypto (PBKDF2-SHA256, 600,000 iterations,
  AES-256-GCM); no extra crypto package. No key in localStorage, on a server, in a log or in a URL.
