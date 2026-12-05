# Mobil 3D Studio

Mobil tarayıcılarda çalışan, dokunmatik uyumlu bir 3D modelleme ve dışa aktarma uygulaması.

## Özellikler

- **3D temel şekiller:** Küp, küre, silindir, koni, torus ve düzlem ekleme
- **Düzenleme:** Konum, döndürme, ölçek ve boyut (mm) düzenleme
- **Sahne araçları:** Nesne seçme, çoğaltma, silme, zemine hizalama, görünürlük
- **Görünüm:** Orbit kontrolleri (döndür/kaydır/yakınlaştır), ızgara aç/kapat, görünümü sıfırla
- **Dışa aktarma:**
  - **STL** (`.stl`) — 3D yazdırma için (ikili veya ASCII)
  - **3MF** (`.3mf`) — renk bilgisiyle birlikte modern 3D üretim formatı
  - **OBJ** (`.obj`) — yaygın ağ formatı
  - **GLB** (`.glb`) — paylaşım/görüntüleme için ikili glTF
- **Geri al / yinele** desteği
- Mobil uyumlu arayüz (dokunmatik kontroller)

## Çalıştırma

Bu proje ES modülleri ve CDN üzerinden Three.js kullandığı için bir statik sunucu ile çalıştırılmalıdır (dosyayı doğrudan `file://` ile açmak çalışmayabilir).

Örnek:

```bash
python3 -m http.server 8080
```

Sonra tarayıcıdan açın:

```
http://localhost:8080
```

### Telefonda kullanma

1. Bilgisayarda sunucuyu başlatın.
2. Telefon ve bilgisayar aynı ağda olsun.
3. Telefon tarayıcısından `http://<bilgisayar-ip>:8080` adresini açın.

İsterseniz uygulamayı bir statik hosting hizmetine (GitHub Pages, Netlify vb.) yükleyerek doğrudan mobil cihazlardan da kullanabilirsiniz.

## Dosya yapısı

- `index.html` — Uygulama arayüzü
- `styles.css` — Stil ve mobil düzen
- `app.js` — 3D sahne, modelleme işlemleri ve dışa aktarma mantığı

## Notlar

- Dışa aktarılan birimler milimetre (mm) olarak yorumlanacak şekilde hazırlanmıştır.
- STL formatı renk bilgisini taşımaz; renkli çıktı için 3MF tercih edilebilir.
