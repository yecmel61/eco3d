# Eco3D Studio

Telefonunuzdan ve tabletinizden 3D modellemenizi sağlayan, dokunmatik öncelikli bir web uygulaması. Kurulum gerektirmez; tarayıcıda çalışır, projelerinizi kaydedebilir ve modellerinizi **STL**, **3MF**, **OBJ** veya **GLB** olarak dışa aktarabilirsiniz.

**Canlı uygulama:** https://yecmel61.github.io/eco3d/

## Öne çıkan özellikler

### Modelleme
- **Temel şekiller:** Küp, küre, silindir, koni, torus, düzlem, kapsül, piramit, dişli, yıldız, yay ve torus knot.
- **Hareketli gizmo:** Taşıma, döndürme ve ölçekleme; 1 mm / 15° / 0.1 mıknatıs adımları.
- **Hassas düzenleme:** Konum, döndürme, ölçek ve mm cinsinden boyut alanları.
- **Çoğaltma ve dizi:** Nesneyi kopyalama, doğrusal dizi oluşturma (X/Y/Z aralığı ve adet).
- **Aynalama:** Seçili nesneyi X, Y veya Z ekseninde aynalayarak yeni nesne oluşturma.
- **Yerleştirme:** Zemine indirme, XZ düzleminde merkezleme.
- **Malzeme presetleri:** Plastik, mat, parlak, metalik, saydam ve kauçuk.
- **Renk paleti:** Hazır renkler ve özel renk seçici.

### Sahne ve görünüm
- Dokunmatik orbit kontrolleri (döndür, kaydır, yakınlaştır).
- Hazır kamera açıları: izometrik, üst, ön, sağ; seçili nesneye odaklanma.
- Izgara ve gölge aç/kapat, görünümü sıfırlama.
- Seçim vurgusu, nesne listesi ve görünürlük kontrolü.
- 3B ölçüm aracı: iki nokta arasındaki mesafe ve eksen farkları.
- **Yazıcı tablası:** Yazıcı presetine göre tabla/hacim sınırı (örn. AD5X 220×220×220 mm), özel ölçü desteği, tabla dışı uyarısı ve “tabla içine sığdır”. 

### Projeler ve çıktı
- **Otomatik kayıt:** Tarayıcıda otomatik olarak saklanır; uygulamayı kapatıp açtığınızda kaldığınız yerden devam edersiniz.
- **Proje dosyası:** `.eco3d` (JSON) olarak kaydetme ve açma.
- **STL:** İkili veya ASCII; 3D baskı için.
- **3MF:** Renk bilgisiyle birlikte modern üretim formatı.
- **OBJ:** Yaygın ağ formatı.
- **GLB:** İkili glTF; paylaşım ve görüntüleme için.
- **PNG ekran görüntüsü:** Saydam arka plan ve yüksek çözünürlük seçenekleriyle.
- **Paylaşım:** Destekleyen cihazlarda Web Share; desteklemeyenlerde dosya indirme.

### İçe aktarma
- **STL, OBJ, GLB/GLTF, 3MF ve PLY** dosyalarını içe aktarma (çoklu dosya seçilebilir).
- Dosya uzantısı eksik/yanlış olsa bile içerik türünü (magic bytes) algılama denemesi.
- Sürükle-bırak ile içe aktarma (destekleyen tarayıcılarda).
- Draco sıkıştırmalı GLB/GLTF desteği.
- Otomatik ölçekleme ve zemine oturtma.
- 3MF/GLB/PLY renklerini mümkün olduğunca koruma; çok parçalı modelleri ayrı nesnelere ayırma.
- İçe aktarılan geometriler proje ve otomatik kayıtla birlikte saklanır.

### Mobil ve çevrimdışı
- Mobil öncelikli, dokunmatik dostu arayüz.
- **PWA:** Ana ekrana eklenebilir; uygulama gibi tam ekran açılır.
- Service worker ile çevrimdışı açılış ve CDN modülleri önbelleği.
- Klavye kısayolları (masaüstü için).

## Klavye kısayolları

| Kısayol | İşlev |
| --- | --- |
| `W` / `E` / `R` | Taşı / Döndür / Ölçekle |
| `M` | Ölçüm modu |
| `G` | Izgara aç/kapat |
| `F` | Seçili nesneye odaklan |
| `Delete` / `Backspace` | Seçili nesneyi sil |
| `Ctrl/⌘ + Z` | Geri al |
| `Ctrl/⌘ + Shift + Z` veya `Ctrl/⌘ + Y` | Yinele |
| `Ctrl/⌘ + D` | Çoğalt |
| `Ctrl/⌘ + S` | Projeyi kaydet |
| `Esc` | Modali / ölçümü / seçimi kapat |
| `?` | Yardım |

## Çalıştırma

Uygulama ES modülleri ve CDN üzerinden Three.js kullandığı için statik bir HTTP sunucusu ile açılmalıdır. `file://` ile doğrudan açmak çalışmayabilir.

```bash
python3 -m http.server 8080
```

Ardından tarayıcıdan `http://localhost:8080` adresini açın.

### Telefonda kullanma

1. Uygulamayı GitHub Pages adresinden açın: https://yecmel61.github.io/eco3d/
2. Tarayıcı menüsünden **“Ana ekrana ekle”** seçeneğini kullanın.
3. Uygulama tam ekran, çevrimdışı destekli bir PWA olarak açılır.

Yerel ağda denemek için bilgisayarda sunucuyu başlatıp telefonun aynı ağdan `http://<bilgisayar-ip>:8080` adresine gitmesi yeterlidir.

## Dosya yapısı

- `index.html` — Arayüz iskeleti ve modaller
- `styles.css` — Mobil öncelikli stil, bileşenler ve responsive düzen
- `app.js` — Three.js sahnesi, modelleme, içe/dışa aktarma, proje ve PWA mantığı
- `manifest.webmanifest` — PWA manifesti
- `sw.js` — Service worker (çevrimdışı önbellek)
- `icons/` — PWA simgeleri

## Notlar

- Model birimleri milimetre (mm) olarak yorumlanır.
- STL renk bilgisini taşımaz; renkli baskı için 3MF tercih edin.
- Yazıcı tablası görsel bir referanstır; dilimleyicideki gerçek yazdırılabilir alan/sınırlar yazıcı profiline göre küçük farklılık gösterebilir.
- Büyük modellerde tarayıcı otomatik kayıt sınırı aşılabilir; bu durumda projeyi `.eco3d` olarak indirmeniz önerilir.
- 3MF/GLB/GLTF içe aktarma Three.js yükleyicileriyle yapılır; çok büyük dosyalarda işlem birkaç saniye sürebilir.
- Harici `.bin`/texture dosyasına bağlı `.gltf` dosyaları tek dosya olarak seçildiğinde açılamaz; bunun yerine `.glb` veya gömülü (embedded) `.gltf` kullanın.

## Lisans

Bu proje kişisel kullanım ve deneme amaçlıdır.
