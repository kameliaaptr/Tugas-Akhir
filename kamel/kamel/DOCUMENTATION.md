# Dokumentasi Proyek

## Judul

Analisis dan Pemetaan Tren Sumber Serangan Jaringan Berdasarkan Alamat IP, Informasi Geolokasi, dan Dimensi Waktu Menggunakan Pendekatan Machine Learning

## 1. Latar Belakang

Volume dan keragaman serangan jaringan terus meningkat. Organisasi membutuhkan cara ringkas untuk: (1) memetakan sumber serangan secara geografis, (2) memahami pola temporal (jam dan hari), dan (3) mengidentifikasi kelompok perilaku serangan (cluster) tanpa label. Pendekatan unsupervised learning berbasis densitas (DBSCAN) memungkinkan deteksi kelompok dan noise (anomali) pada data multi-dimensi (lokasi + waktu) tanpa asumsi bentuk cluster tertentu.

## 2. Tujuan

1. Membersihkan dan memperkaya log serangan dengan informasi geolokasi dan dimensi waktu.
2. Mengelompokkan sumber serangan berdasarkan kedekatan spasial dan temporal.
3. Menyediakan metrik ringkas (top negara, top attack, distribusi jam/hari, ringkasan cluster) dalam format JSON untuk dashboard.
4. Membangun dashboard interaktif untuk eksplorasi pola.

## 3. Ruang Lingkup & Batasan

- Dataset statis (tidak real‑time).
- Resolusi temporal dibatasi pada granularity jam (hour) untuk clustering.
- GeoLite2 digunakan: akurasi kota/koordinat dapat bervariasi.
- Fitur clustering: latitude, longitude, hour (dapat diperluas).
- Hanya satu algoritma clustering (DBSCAN) digunakan.

## 4. Data Sumber

CSV: `Project data TA.csv` berisi kolom kunci: Timestamp, Source IP, Country, Destination IP, Hostname, Attack Name, Action, Url Request, Count.

## 5. Pipeline Teknis

| Langkah | Deskripsi                                                                                             | Output Antara             |
| ------- | ----------------------------------------------------------------------------------------------------- | ------------------------- |
| 1       | Load & cleaning (parse Timestamp, drop NaT)                                                           | Dataframe bersih          |
| 2       | Feature extraction (hour, day_of_week, date)                                                          | Fitur temporal            |
| 3       | Geo-enrichment (GeoLite2 lookup per Source IP dengan cache dictionary)                                | latitude, longitude, city |
| 4       | Clustering (StandardScaler + DBSCAN; sampling jika >40k baris untuk efisiensi memori)                 | Label cluster / noise     |
| 5       | Agregasi (jam, hari, heatmap jam x hari, top negara, top attack, top IP, ringkasan cluster, map data) | Dataframe ringkas         |
| 6       | Ekspor ke JSON (`output/*.json`)                                                                      | File JSON siap dashboard  |

## 6. Machine Learning: DBSCAN

- Alasan pemilihan: Tidak perlu jumlah cluster a priori, mampu mendeteksi noise, bentuk cluster arbitrer.
- Fitur dipakai: (latitude, longitude, hour). Hour memungkinkan mengelompokkan bukan hanya lokasi tetapi juga kecenderungan waktu kemunculan serangan.
- Standardisasi: Z-score agar tiap dimensi kontribusinya seimbang.
- Parameter awal: eps=0.3, min_samples=10 (disarankan eksplorasi grid kecil untuk validasi deskriptif).
- Interpretasi: label -1 = noise (titik tidak cukup dukungan densitas), label >=0 = cluster.

## 7. Evaluasi Deskriptif (Bukan Akurasi)

Karena unsupervised & tanpa label ground-truth, evaluasi berupa:

- Jumlah cluster terbentuk & distribusi ukuran.
- Rasio noise (% titik label -1).
- Dominasi attack type & country per cluster.
- Rentang waktu (start-end) tiap cluster.
- Distribusi hour & day per cluster.

## 8. Struktur Kode Utama (`process_data.py`)

Fungsi:

- `load_and_clean_data()`: parsing & pembersihan.
- `enrich_features()`: ekstraksi dimensi waktu + geolokasi (cache IP).
- `perform_clustering()`: sampling jika baris > 40.000, scaling, DBSCAN, assign label (noise = -1).
- `aggregate_data()`: agregasi + ringkasan cluster otomatis (centroid, top attack, top country, time window, distribusi hour/day, mapping original_label -> cluster_id display) termasuk heatmap dan top IP.
- `export_to_json()`: serialisasi hasil.

## 9. Output JSON

| File                  | Struktur Utama (field)                                                                                                                                           |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| attacks_by_hour.json  | [{ hour, total_attacks }]                                                                                                                                        |
| attacks_by_day.json   | [{ day_of_week, Count }] (Count = total serangan per hari)                                                                                                       |
| top_countries.json    | [{ Country, Count }] (Top 20)                                                                                                                                    |
| top_attacks.json      | [{ Attack Name, Count }] (Top 20)                                                                                                                                |
| top_ips.json          | [{ Source_IP, Count }] (Top 20 IP sumber)                                                                                                                        |
| hour_day_heatmap.json | [{ day_of_week, hour, Count }] (matriks intensitas jam x hari)                                                                                                   |
| map_data.json         | [{ latitude, longitude, Attack Name, Country, city, cluster, hour, day_of_week }] (hanya baris yang memiliki label cluster; noise tidak selalu muncul)           |
| cluster_summary.json  | [{ original_label, cluster_id, num_points, centroid_lat, centroid_lon, top_attack, top_country, time_start, time_end, hour_distribution[], day_distribution[] }] |

## 10. Dashboard (folder `dashboard/`)

Komponen:

- Filter (Cluster, Negara, Jenis Serangan).
- Grafik: Distribusi Jam, Hari, Top Attack, Top Country.
- Peta Leaflet (marker berwarna per cluster, noise abu-abu). Tooltip menampilkan cluster, attack, country, city, waktu.
- Ringkasan otomatis + daftar ringkasan cluster.
- Warna & tipografi: Inter, netral putih, gaya kartu modern.
- Penamaan cluster human-friendly: original_label dipetakan ke `Cluster 1..N` berdasarkan ukuran (descending), noise ditampilkan sebagai "Noise".

## 11. Ringkasan Cluster (Metode Penomoran)

1. Ambil semua label != -1.
2. Hitung ukuran tiap label, urutkan menurun.
3. Assign display id (1..N) sesuai urutan; simpan mapping (original_label -> cluster_id).
4. Gunakan mapping untuk legend, popup, dan ringkasan.

## 12. Potensi Pengembangan

- Tambah fitur: frekuensi per Source IP, agresivitas (jumlah URL unik per IP), waktu dalam menit (minute_of_day) untuk resolusi lebih halus.
- Param tuning otomatis (misal evaluasi Silhouette adaptif setelah transform ke ruang jarak haversine + waktu diskalakan).
- Heatmap spasio-temporal atau time-lapse animasi (slider jam).
- Integrasi real-time ingestion (websocket) jika dataset dinamis.

## 13. Kinerja & Optimasi

- GeoIP lookup di-cache (dictionary) menghindari query berulang.
- Sampling otomatis (threshold 40.000 baris) mengurangi beban memori saat clustering.
- StandardScaler menormalkan skala heterogen.
- Agregasi dilakukan pada keseluruhan dataset (bukan hanya sampel) sehingga metrik tetap representatif.

## 14. Keamanan & Privasi

- Data IP bersifat sensitif; saat publikasi, pertimbangkan masking sebagian oktet jika diperlukan.
- Tidak menyimpan PII lain.

## 15. Cara Menjalankan

1. Pastikan file `GeoLite2-City.mmdb` tersedia di root proyek.
2. (Direkomendasikan) Buat dan aktifkan virtual environment Python.
3. Install dependensi dari `requirements.txt`.
4. Jalankan pipeline: `python process_data.py` → menghasilkan folder `output/` berisi JSON baru.
5. Jalankan server lokal dan buka dashboard di browser.
6. Gunakan filter & panel ringkasan untuk eksplorasi.

### 15.1 Membuat & Mengaktifkan Virtual Environment

```bash
# Cek versi python
python --version

# Buat virtual environment bernama venv
python -m venv venv

# Aktivasi (pilih sesuai shell)
# PowerShell
venv\Scripts\Activate.ps1
# CMD
venv\Scripts\activate.bat
# Git Bash / Bash
source venv/Scripts/activate

# (Opsional) upgrade pip
pip install --upgrade pip

# Install dependensi
pip install -r requirements.txt
```

### 15.2 Menjalankan Pipeline Data

```bash
python process_data.py
```

Output yang dihasilkan di folder `output/`:
`attacks_by_hour.json, attacks_by_day.json, top_countries.json, top_attacks.json, top_ips.json, hour_day_heatmap.json, map_data.json, cluster_summary.json`

Jika muncul pesan database tidak ditemukan, unduh `GeoLite2-City.mmdb` (akun gratis MaxMind) dan letakkan di root.

### 15.3 Menjalankan Dashboard

Gunakan server sederhana agar permintaan fetch JSON tidak diblokir.

```bash
# Dari root proyek
python -m http.server 8000
```

Buka: `http://localhost:8000/dashboard/index.html`

Alternatif port:

```bash
python -m http.server 9000
```

### 15.4 Regenerasi Setelah Update Data

1. Ganti / update `Project data TA.csv`.
2. Jalankan ulang: `python process_data.py`.
3. Refresh halaman dashboard.

### 15.5 Troubleshooting

| Masalah                             | Penyebab                          | Solusi                                                          |
| ----------------------------------- | --------------------------------- | --------------------------------------------------------------- |
| ModuleNotFoundError                 | venv belum aktif / belum install  | Aktifkan venv, jalankan `pip install -r requirements.txt`       |
| GeoLite2-City.mmdb tidak ditemukan  | File belum diunduh / salah lokasi | Unduh dari MaxMind, letakkan di root proyek                     |
| Dashboard tidak menampilkan data    | Membuka file langsung (file://)   | Jalankan `python -m http.server` dan akses via http://localhost |
| Output JSON tidak berubah           | Pipeline belum dijalankan ulang   | Jalankan ulang `python process_data.py`                         |
| Semua titik noise / cluster sedikit | Parameter eps terlalu kecil       | Tingkatkan eps (misal 0.3 → 0.4) di `perform_clustering`        |
| Memory tinggi saat clustering       | Dataset sangat besar              | Sesuaikan `sample_size` atau turunkan fitur                     |

### 15.6 Penyesuaian Parameter Clustering

Edit bagian:

```python
dbscan = DBSCAN(eps=0.3, min_samples=10, metric='euclidean')
```

Re-run pipeline untuk melihat efeknya (perhatikan perubahan jumlah cluster & noise).

### 15.7 Validasi Cepat Hasil

Periksa ringkasan: buka `cluster_summary.json` dan pastikan:

- `cluster_id` berurutan mulai 1.
- `num_points` masuk akal (tidak semua 1 kecuali data sangat terfragmentasi).
- Distribusi jam/hari mencerminkan pola yang terlihat di grafik global.

## 16. Interpretasi Hasil (Template Pelaporan)

- "Cluster 1 mendominasi dengan X titik (Y% dari total titik berlabel) berlokasi di region A, puncak aktivitas jam 02–04 UTC, didominasi attack type Z."
- "Noise sebesar N% menunjukkan banyak permintaan terisolasi tanpa densitas spasial-temporal cukup."
- "Top country Indonesia menyumbang M% total serangan, terutama pada Cluster 2 dengan pola jam kerja lokal."

## 17. Kesimpulan (Template)

Pendekatan DBSCAN efektif memisahkan kelompok serangan berdasarkan densitas spasio-temporal dan mengidentifikasi noise. Dashboard mempermudah eksplorasi pola jam/hari, negara dominan, serta karakteristik cluster. Informasi ini dapat mendukung prioritisasi mitigasi dan pemahaman peta risiko.

## 18. Saran (Template)

- Lanjutkan dengan fitur tambahan (sequence, protokol, ukuran payload jika tersedia).
- Gunakan validasi silang parameter eps/min_samples terhadap stability cluster.
- Ekspor endpoint API untuk integrasi SIEM.

---

Dokumentasi ini dapat langsung dimasukkan ke laporan (sesuaikan angka aktual hasil analisis). Tambahkan tabel ringkasan nyata dari `cluster_summary.json` setelah eksekusi final.
