# Capsule

[English](README.md) · [Kurulum](docs/hosts/index.md) · [v1.7.0 sürümünü indir](https://github.com/hakiyaka/capsule/releases/tag/v1.7.0)

## Testimizde %81 token tasarrufu

[15 komutun sonuçlarını](BENCHMARK.md#token-savings) yapay zekâya göstermek için **32.218 yerine 6.123 token** yeterli oldu.

```text
Capsule olmadan  ████████████▌ 100 token
Capsule ile      ██▍            19 token
```

**15 sonucun tamamını** tek bir karakter kaybetmeden geri aldık.

Capsule, uzun metinlerde önce önemli kısımları gösterir. Böylece aynı sohbete daha fazla iş sığar. Gerektiğinde metnin tamamına dönebilirsiniz.

[Görsel testinde](docs/hosts/images.md) Capsule, **10 ekran görüntüsünün 7’sinde** yalnızca değişen alanı gönderdi. On görüntüyü de tek bir piksel kaybetmeden geri aldık.

Capsule, dosya sürümlerini, komut çıktılarını ve özgün görselleri otomatik olarak yerelde saklar. [Bağlam sıkıştırıldığında](docs/hosts/continuity.md) aynı sohbette kaldığınız yerden devam edebilirsiniz.

*Tasarruf yaptığınız işe göre değişir.*

> Aynı [1.000 satırlık örnek raporu](BENCHMARK.md#one-failed-order) iki araçla özetledik. Diğer araç “0 hata” gösterdi. Capsule ise **0742 numaralı siparişteki çift ödemeyi** yakaladı.

**[Capsule’ü kurun](docs/hosts/multi-host.md)** · T3 Code, Claude Code, Antigravity ve Codex

[Kendi tasarrufunuzu görün](docs/hosts/signed-metrics.md) · Asistanınıza “Capsule bu projede sonuçları yüzde kaç kısalttı?” diye sorun.

[Test sonuçları](BENCHMARK.md#token-savings) · [Gizlilik](PRIVACY.md) · [Güvenlik](SECURITY.md)
