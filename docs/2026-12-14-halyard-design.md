# Halyard — Tasarım Dokümanı

**Hackathon:** Stellar Hacks: Full Orbit (DoraHacks)
**Teslim:** 29 Aralık 2026 23:00 TR (20:00 UTC). Hedef: 28 Aralık.
**Kod başlangıcı:** 14 Aralık 19:00 TR'den sonra. Sadece bu tarihten sonraki iş puanlanıyor; repo da bu saatten sonra açılacak.

## 1. Amaç ve neden

Stellar'daki normal hesaplar Ed25519 imzası kullanıyor. NIST bu imzayı 2030'dan sonra kullanımdan kaldıracak, kuantum bilgisayarlara karşı da güvenli değil. Protocol 30 (Bell) ile Soroban kontratları kuantuma dayanıklı ML-DSA imzasını doğrulayabiliyor. Bu özellik 23 Kasım'dan beri mainnet'te, ama bunu kullanan son kullanıcı ürünü neredeyse yok.

**Halyard:** Stellar varlıklarını ML-DSA ile korunan bir kasaya taşıyan, harcama yetkisini ise limitli olarak devreden bir smart account.

- Kasanın sahibi ML-DSA anahtarı. Para çekmek, kural değiştirmek ve yetki vermek sadece bu anahtarla yapılıyor.
- Sahip, bir agent'a ya da uygulamaya normal (Ed25519) bir anahtarla limitli harcama yetkisi veriyor: belirli bir dönemde toplam bütçe ve sadece onaylı alıcılar.
- Agent anahtarı çalınsa ya da ileride kuantumla kırılsa bile kayıp, limitle sınırlı kalıyor. Sahip, ML-DSA imzasıyla yetkiyi tek işlemle iptal ediyor.

**Neden kazanabilir:** Puanlama 30 çalışan ürün, 25 yenilik, 25 pazar uyumu ve 20 kod kalitesi üzerinden. Tek başına "ML-DSA hesap" fikri zaten yapılmış: resmi örnek, Starseal, Perch ve Nido var. Agent limitleri tek başına da yapılmış. Halyard ikisini, göç akışı ve kullanılabilir bir arayüzle tek ürün olarak birleştiriyor.

## 2. Hedefler

1. ML-DSA-65 sahip anahtarıyla korunan smart account, Stellar testnet'te deploy edilmiş olacak.
2. Agent yetkisi: Ed25519 anahtar, dönemlik harcama limiti ve alıcı izin listesi.
3. **Göç akışı:** Normal G-hesaptaki XLM/USDC tek akışla kasaya taşınacak. Ekranda "eski hesap kuantuma açık, kasa değil" karşılaştırması olacak.
4. **İptal:** Sahip, ML-DSA imzasıyla agent yetkisini kaldıracak.
5. **Demo agent:** Kural tabanlı bir script. Limit içi ödemeler geçecek, limit dışı ve izinsiz alıcıya giden ödemeler zincirde reddedilecek.
6. README'de tüm kontrat ID'leri ve tx hash'leri, ayrıca "How to run" bölümü ve tek komutla çalışan demo olacak.

## 3. Kapsam dışı

- Normal G-hesapların kendisini kuantum güvenli yapmak. Bu protokol değişikliği ister, mümkün değil.
- Mainnet'e deploy ve gerçek para. Sadece testnet kullanılacak.
- Çoklu imza, sosyal kurtarma, donanım cüzdanı.
- x402/MPP ödeme entegrasyonu. Bu alan Ideas sekmesinde "zaten çok yapıldı" listesinde. Demo, normal token transferleriyle yapılacak.
- Ücretli LLM API'si. Demo agent kural tabanlı olacak.
- Denetimden geçmiş güvenlik iddiası. README'de açıkça "denetlenmedi, sadece testnet" yazacak.

## 4. Başarısızlık sayılacak durumlar

- Demonun bir kısmının mock olup bunun gizlenmesi. Jüri doğrulayamadığı her şeyi "yapılmadı" sayıyor.
- Herhangi bir anahtarın ya da secret'ın repoya girmesi.
- Resmi örneğin ya da Starseal'ın neredeyse aynısı gibi görünmek.
- Jürinin README'yi izleyip projeyi çalıştıramaması.

## 5. Kısıtlar

- Rust/Soroban: soroban-sdk 30.x, stellar-cli 30.0.1 veya üstü.
- Geliştirici TypeScript'çi. Rust kısmı küçük tutulacak, ağırlık TS'de olacak.
- Ücretsiz: testnet, Friendbot faucet, Vercel veya statik hosting.
- Güvenlik:
  - `.env` gitignore'da olacak, repoda sadece boş bir `.env.example` bulunacak.
  - Demo anahtarları sadece testnet için ve script ile üretilecek.
  - ML-DSA özel anahtarı tarayıcıda tutulacak, sunucuya gönderilmeyecek.
- Üçüncü taraf kod lisansına uygun kullanılacak, README'de belirtilecek: OpenZeppelin stellar-contracts (MIT), Starseal (MIT, kullanılırsa), @noble/post-quantum (MIT).

## 6. Yaklaşımlar

| | Yaklaşım | Artı | Eksi |
|---|---|---|---|
| **A (seçildi)** | OpenZeppelin smart account + ML-DSA verifier + OZ spending limit policy + kendi yazdığımız alıcı izin listesi policy'si | Denetlenmiş framework, az Rust, "kod kalitesi" puanı yüksek | OZ API'sini öğrenme süresi |
| B | Sıfırdan custom account kontratı (resmi ML-DSA örneği + elle limit mantığı) | Tam kontrol, tek kontrat | Daha çok Rust, hata riski yüksek, güvenlik mantığını kendimiz yazmış oluruz |
| C | Sadece kuantum kasası, limit yok | En hızlı | Yenilik puanı düşük, resmi örnekle neredeyse aynı |

**Neden A:** Rust kısmı küçük kalıyor ve güvenlik açısından kritik mantık denetlenmiş koddan geliyor. Bizim yazdığımız tek yeni kontrat alıcı izin listesi policy'si ve gerekirse ML-DSA verifier oluyor.

## 7. Mimari (taslak)

```
Kullanıcı (tarayıcı)                       Stellar testnet
┌──────────────────────┐            ┌─────────────────────────────────┐
│ Halyard web paneli   │            │ Halyard smart account (OZ)      │
│ - ML-DSA anahtar üret│──imza────▶ │  Kural 1 "Sahip": signer =      │
│   (@noble/post-quant)│            │    ML-DSA verifier + pubkey     │
│ - Göç akışı          │            │    → her şeye yetkili           │
│ - Agent ekle/iptal   │            │  Kural 2 "Agent": signer =      │
│ - Limit/kalan bütçe  │            │    Ed25519 agent key            │
└──────────────────────┘            │    policy = spending limit      │
                                    │    policy = alıcı izin listesi  │
Demo agent (Node/TS) ──Ed25519────▶ │    kapsam = sadece token transfer│
 - limit içi öder: ✅ geçer         └─────────────────────────────────┘
 - limit dışı: ❌ reddedilir              ▲            ▲
 - izinsiz alıcı: ❌ reddedilir    ML-DSA verifier   Policy kontratları
```

**Repo yapısı (öneri):**
```
halyard/
  contracts/          Rust: account, mldsa-verifier (veya Starseal), allowlist-policy
  app/                TS: web paneli (Vite + React)
  agent/              TS: demo agent scripti
  scripts/            deploy + demo senaryosu (tek komut)
  README.md           What/Who/How to run/Contract IDs/Tx hashes/Lisanslar/Sınırlar
  .env.example
```

## 8. Demo senaryosu (videoda ve README'de)

1. Kullanıcı tarayıcıda ML-DSA anahtarı üretiyor, kasa deploy ediliyor.
2. Göç: G-hesaptan kasaya 1.000 test XLM (veya USDC) taşınıyor.
3. Sahip, agent'a "günde en fazla 50, sadece Alıcı-A ve Alıcı-B" yetkisi veriyor. İşlem ML-DSA ile imzalanıyor.
4. Agent Alıcı-A'ya 20 gönderiyor ✅, Alıcı-B'ye 25 gönderiyor ✅.
5. Agent Alıcı-A'ya 10 daha göndermeye çalışıyor ❌ (limit aşıldı). Alıcı-C'ye 5 göndermeye çalışıyor ❌ (izin listesinde değil).
6. Saldırı senaryosu: agent anahtarı "çalındı". Saldırgan tüm bakiyeyi çekmeye çalışıyor ❌.
7. Sahip, ML-DSA imzasıyla agent'ı iptal ediyor. Sonraki agent işlemi ❌.
8. Her adımın tx hash'i panelde ve README'de görünüyor.

## 9. Kararlaştırılanlar

- İsim: Halyard (çakışma kontrolü yapıldı; kripto cüzdan alanında aynı isimde proje bulunamadı).
- Vitrinde kuantum güvenliği, fark yaratan özellik limitli yetki.
- Sadece testnet, ücretsiz araçlar, kural tabanlı agent.

## 10. Builder'a bırakılanlar

- ML-DSA verifier: Starseal'ın verifier'ını kullanmak ya da ~50 satırlık kendi verifier'ımızı yazmak. Öneri: lisans ve uyumluluk kontrolünden sonra hangisi daha hızlıysa.
- ML-DSA parametre seti: 65 öneriliyor (resmi örnekle aynı).
- Token: native XLM SAC mı, testnet USDC mi. Öneri: XLM, çünkü faucet'ten kolay alınıyor.
- Spending limit dönemi: ledger sayısıyla, demo için kısa bir dönem.
- UI kütüphanesi ve stil.
- Testler: Rust unit testleri (limit, izin listesi, iptal) ve TS entegrasyon scripti.

## 10b. Benim verdiğim kararlar (builder kontrolünden)

- **İşlem ücretini kim ödüyor:** Smart account kendi işlemini gönderemez. Her işlemi bir G-hesap ödüyor; yetki, imzalı auth entry ile kasadan geliyor. Demoda bu G-hesap kullanıcının eski hesabı, agent için ise ayrı bir testnet hesabı.
- **Alıcı izin listesi nasıl çalışıyor:** Agent kuralı sadece token kontratının `transfer` çağrısını kapsıyor. Policy, çağrının argümanlarından alıcıyı (`to`) okuyup listeyle karşılaştırıyor.
- **ML-DSA anahtarının saklanması:** Tarayıcı belleğinde tutuluyor, kullanıcı şifreli bir yedek dosyası indirebiliyor. Hiçbir sunucuya gitmiyor.
- **Göç:** G-hesaptan kasa adresine normal bir token transferi. Ekstra kontrat gerekmiyor.

## 11. Riskler

| Risk | Önlem |
|---|---|
| OZ smart account + harici ML-DSA verifier entegrasyonu beklenenden zor | İlk gün spike: sadece ML-DSA imzalı bir transferi testnet'te geçir. Olmazsa B yaklaşımına düş. |
| ML-DSA imzası büyük (~3,3 KB), tx kaynak limitleri | Spike'ta ölç. Sadece sahip işlemlerinde kullanılıyor, agent işlemleri Ed25519. |
| 14 günde yetişmemesi | Sıra: kontrat + demo script → panel → göç akışı → cilalama. Göç akışı gerekirse sadeleşir. |
| Benzer proje çıkması | Ayırt edici olan birleşim: kuantum kasası + limitli agent + göç + panel. README ilk paragrafta bunu söylesin. |
