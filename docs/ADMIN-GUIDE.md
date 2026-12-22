# Panduan Admin EZI Inventory

Panduan untuk Admin EZI dan orang yang merawat PC host. Pemasangan ada di [INSTALLATION.md](INSTALLATION.md), akses dari perangkat lain di [USER-ACCESS.md](USER-ACCESS.md).

## 1. Backup database

Backup adalah satu-satunya cara memulihkan data jika PC host rusak. **Excel export bukan backup** dan tidak bisa memulihkan EZI.

EZI membuat backup sendiri:

- **Otomatis** sekali sehari selama EZI berjalan.
- **Sebelum update** oleh installer.
- **Sebelum import CSV** dan **sebelum restore**.
- **Manual** lewat halaman **Backup** di EZI (Admin) atau **Start Menu > EZI Inventory > Backup sekarang**.

EZI menyimpan **14 backup otomatis terbaru** dan **14 backup lain terbaru** (manual, sebelum update, sebelum import, sebelum restore) di `C:\ProgramData\EZI\backups`; yang lebih lama dihapus otomatis.

**Penting:** backup itu ada di PC yang sama. Jika hard disk PC host rusak, backupnya ikut hilang. Karena itu, **seminggu sekali** buka halaman **Backup** di EZI, unduh backup terbaru, lalu simpan di flashdisk atau PC lain. Tanpa salinan di luar PC host, data tidak bisa dipulihkan jika PC host rusak.

## 2. Restore dari backup

Restore **mengganti semua data EZI** dengan isi file backup. Lakukan hanya jika memang perlu (data rusak, salah besar, atau pindah PC).

1. Di PC host, buka **Start Menu > EZI Inventory > Restore dari backup**, lalu klik **Yes** saat diminta izin Administrator.
2. Pilih file backup (`.sql.gz`). Defaultnya folder `C:\ProgramData\EZI\backups`; file yang diunduh dari halaman Backup juga bisa dipilih.
3. Baca peringatannya, ketik `YA`, lalu tekan Enter.
4. EZI otomatis:
   - membuat backup **"Before restore"** dari data saat ini,
   - menghentikan EZI,
   - memuat data dari file,
   - memperbarui struktur database jika backup berasal dari versi lama,
   - menyalakan EZI dan menjalankan smoke test.
5. Login dan periksa datanya.

Jika restore gagal, jendela menyebut nama file backup "Before restore". Jalankan Restore lagi dengan file itu untuk kembali ke keadaan sebelumnya.

**Uji restore:** sebelum EZI dipakai penuh, latih restore sekali di PC uji (bukan PC host produksi). Dengan begitu Anda tahu caranya sebelum benar-benar butuh.

## 3. Ganti PC host

1. Di PC lama (jika masih menyala): **Uninstall EZI**, pilih **Pindah ke PC lain**, lalu simpan backup terakhir di flashdisk. Jika PC lama rusak, pakai backup terbaru yang pernah Anda unduh.
2. Di PC baru: pasang EZI dengan installer yang sama ([INSTALLATION.md](INSTALLATION.md)). Lewati pembuatan Admin pertama; restore akan menggantinya.
3. Di PC baru: **Start Menu > EZI Inventory > Restore dari backup**, lalu pilih file backup dari flashdisk.
4. Login dengan akun lama dan periksa data.
5. Beri tahu pengguna alamat baru ([USER-ACCESS.md](USER-ACCESS.md)).

## 4. Update dan rollback

**Update otomatis (mulai versi 1.2):** EZI memeriksa rilis baru sendiri, memasangnya saat tidak ada yang memakai EZI, tanpa bertanya. Cara kerjanya:

- Sebuah tugas Windows (`EZI Updater`, berjalan sebagai SYSTEM) memeriksa repo rilis publik lewat HTTPS paling sering tiap 12 jam. Tidak ada data kantor yang dikirim: hanya dua permintaan GET ke GitHub.
- Berkas installer diunduh dan **SHA-256**-nya harus cocok dengan `SHA256SUMS.txt` dari rilis yang sama. Yang tidak cocok dihapus dan tidak pernah dijalankan.
- Pemasangan menunggu EZI **sepi**: tidak ada permintaan yang berjalan dan 10 menit tanpa aktivitas. Installer membuat backup "Before update" lebih dulu; data tidak diubah.
- EZI restart sekitar satu menit saat pemasangan. Tanpa internet, tidak ada yang terjadi dan tidak ada pesan yang mengganggu.
- Di **Cadangan data** ada kartu **Pembaruan program**: versi terpasang dan terbaru, kapan terakhir diperiksa, kotak **Pasang pembaruan otomatis** (matikan bila ingin memasang sendiri; Anda tetap diberi tahu ada versi baru), dan tombol **Perbarui sekarang**. Spanduk yang sama muncul di atas halaman untuk Admin (Staff tidak melihatnya). Perbarui sekarang berjalan paling lama 5 menit kemudian, tidak menunggu EZI sepi, dan EZI restart: semua pengguna terputus sebentar.
- Bila pemasangan gagal, EZI dinyalakan lagi otomatis dan spanduk menampilkan pesan dengan tombol **Coba lagi**. Pemasangan otomatis yang gagal diulang setelah 24 jam, paling banyak 3 kali per versi. Tidak ada pemulihan otomatis file program; data aman di backup "Before update" (lihat Rollback di bawah).

**PC yang masih versi 1.0 atau 1.1 tidak punya pemeriksa update.** Pasang versi terbaru **satu kali secara manual** (lihat [INSTALLATION.md](INSTALLATION.md) bagian 7). Data, port, dan opsi lama dipertahankan; setelah itu PC tersebut ikut update otomatis.

**Update manual:** jalankan installer versi baru di PC host. Installer membuat backup "Before update" sebelum mengganti apa pun (lihat [INSTALLATION.md](INSTALLATION.md) bagian 7).

**Rollback** (jika versi baru bermasalah). Perubahan database tidak bisa dibatalkan begitu saja, jadi rollback memakai backup yang dibuat tepat sebelum versi baru dipasang:

1. **Matikan pembaruan otomatis**, kalau tidak EZI akan memasang versi baru itu lagi: di **Cadangan data**, hilangkan centang **Pasang pembaruan otomatis**. Bila halaman EZI tidak bisa dibuka, jalankan di PowerShell Administrator: `New-Item -ItemType File -Force "C:\ProgramData\EZI\update\flags\auto-update.off"`.
2. Di `C:\ProgramData\EZI\backups`, **catat nama file "before-update"** yang tanggalnya saat versi baru dipasang. Salin file itu ke tempat lain.
3. **Stop EZI** (Start Menu).
4. Jalankan installer **versi sebelumnya**. Installer ini juga membuat backup "before-update" baru dari data versi baru: **bukan** file itu yang dipulihkan.
   - Khusus kembali dari 1.3 ke 1.2: sesudah pemasangan, hapus folder yang namanya diawali `202612` di `C:\Program Files\EZI\app\prisma\migrations` (minta izin Administrator). Tanpa ini, langkah Restore menerapkan lagi perubahan database versi 1.3 pada data lama.
5. **Restore dari backup**, lalu pilih file yang Anda catat di langkah 2.
   - Kembali dari 1.3.2 ke 1.3.1 tidak perlu langkah tambahan: installer 1.3.1 membersihkan sendiri berkas perubahan database yang lebih baru.
   - Kembali dari 1.4.0 ke 1.3.2: database tidak berubah. Versi 1.3.2 hanya menyimpan **14 backup secara total**, jadi saat dipasang ia bisa menghapus backup lama, termasuk file "before-update" Anda. Salinan dari langkah 2 wajib ada; taruh kembali ke folder `backups` sebelum Restore.
6. Periksa data. Data yang dibuat sesudah versi baru dipasang tidak ikut. Jangan pernah memulihkan database tanpa backup "before-update". Nyalakan lagi pembaruan otomatis hanya sesudah ada rilis perbaikan.

### QR code dan foto barang

Halaman detail barang menampilkan **foto** barang (satu foto, JPEG, PNG, atau WebP, diunggah dari form barang) dan **QR code** dari kode barang di bawah foto (isinya teks kode barang; pindai dengan kamera HP). Di bawah QR code ada dua tombol: **Unduh PNG** menyimpan file bernama `qr-<nama barang>.png` dan **Cetak label** mencetak label (nama barang dan QR code saja). Foto ikut dalam backup dan kembali saat restore. Aplikasi desktop punya tombol **Unduh PNG** di bawah QR code (file masuk folder Unduhan, hanya simbol QR tanpa nama atau kode); tombol **Cetak label** di desktop mengirim gambar QR code (tanpa nama barang) ke dialog cetak Windows. Staff melihat QR code tetapi tidak melihat kode sebagai teks (lihat [USER-ACCESS.md](USER-ACCESS.md) bagian 5).

**Label lama (versi 1.2.0 ke bawah).** Sebelum 1.2.1 label memakai barcode Code 128. Label itu tidak terbaca kamera HP dan tidak ada lagi di aplikasi, jadi **cetak ulang** label barang dari halaman detail barang.

## 5. Admin kedua

Admin boleh menyetujui pinjaman atau pengajuan beli **miliknya sendiri** (mulai 1.3.2). Menolak milik sendiri tidak bisa; batalkan saja. Admin juga boleh membatalkan draf pengajuan beli milik Staff. Tetap buat minimal **dua akun Admin** supaya EZI bisa dikelola jika satu Admin lupa password.

## 6. Export Excel

Halaman Reports, Items, dan Dashboard punya tombol **Export Excel**. File Excel hanya untuk dibaca dan dianalisis. Mengubah file Excel **tidak** mengubah data EZI, dan Excel **bukan** backup.

## 7. Merawat PC host

- **Jangan biarkan PC host tidur (sleep/hibernate)** selama jam kerja: Settings > System > Power > Screen and sleep > "Put my device to sleep after": **Never** (saat tersambung listrik). Layar boleh mati.
- **Beri IP tetap** untuk PC host (DHCP reservation di router, minta pengelola jaringan) supaya alamat EZI tidak berubah.
- Pastikan jaringan Windows di PC host diset **Private** (Settings > Network & Internet > properti jaringan), supaya perangkat lain bisa membuka EZI.
- Jika opsi "Jalankan otomatis" tidak dicentang saat install, nyalakan EZI setiap pagi: **Start Menu > EZI Inventory > Start EZI**.
- Windows Update aman: EZI menyala lagi sendiri setelah restart (jika opsi otomatis dicentang).
- Simpan salinan backup di luar PC host secara rutin (bagian 1).

## 8. Log

**Start Menu > EZI Inventory > Lihat log** membuka `C:\ProgramData\EZI\logs` (Windows bisa meminta izin Administrator). Isinya: log install/update/restore/uninstall, log service, dan `ezi-error.log`. Kirim file log terbaru ke pengelola IT saat melapor masalah.

## 9. Baru di versi 1.3.1

Tampilan web dan EZI Desktop diganti. Alur lama tetap sama; yang bertambah ada di bawah ini.

### Pengembalian sebagian dan kondisi barang

Saat **Catat pengembalian**, isi untuk tiap barang berapa yang **Baik**, **Rusak**, dan **Hilang**. Boleh sebagian dan boleh berkali-kali; pinjaman tetap "dipinjam" sampai semuanya tercatat. **Hanya yang Baik yang menambah stok.** Rusak dan hilang tercatat di pinjaman. Bila barang rusak sudah diperbaiki, masukkan lagi lewat penyesuaian stok.

### Pengingat jatuh tempo

Pinjaman yang harus kembali dalam 3 hari (atau sudah terlambat) tampil di Beranda, di daftar peminjaman, dan sebagai angka di menu **Peminjaman**. Pengingat hanya ada di dalam EZI; tidak ada email atau notifikasi Windows.

### Hitung Stok (Admin)

1. Buka **Hitung Stok > + Hitung baru**, beri nama, lalu pilih barang awalnya: semua barang aktif, satu area, satu jenis, satu tempat simpan, atau barang pilihan.
2. Isi jumlah yang ada di rak (atau pakai **Scan**). Angka tersimpan sementara dan **stok belum berubah**.
3. Tekan **Simpan**. Semua selisih disesuaikan sekaligus, lalu kolom dikosongkan untuk hitungan berikutnya. Tiap simpan masuk riwayat dan bisa diekspor ke Excel.

Simpan **ditolak** bila ada barang yang akan menjadi negatif atau sudah nonaktif, atau bila sesudah dihitung ada penyesuaian atau pembatalan transaksi untuk barang yang selisih. Hitung ulang barang yang disebut di pesan. Menghapus hitung stok menghapus daftar dan riwayatnya; penyesuaian stok yang sudah dibuat tetap ada.

### Scan QR lewat foto

Tombol **Scan** ada di halaman Barang, barang keluar, form peminjaman, dan Hitung Stok. Di HP, tombol itu membuka kamera: foto label QR-nya, atau ketik kodenya bila tidak terbaca. Foto tidak dikirim ke server. Di EZI Desktop, pilih file foto atau ketik kodenya. Kamera langsung (tanpa memotret) belum tersedia.

## 10. Baru di versi 1.3.2

Semua fitur di bagian ini khusus Admin, kecuali disebut lain. Foto lampiran ikut dalam backup dan kembali saat restore.

### Draf pengajuan beli dari stok menipis

Di **Pengajuan beli**, tekan **Buat draf dari stok menipis**. EZI mendaftar barang aktif yang menipis atau habis dan belum ada di pengajuan terbuka. Ubah jumlahnya bila perlu, lalu **Buat draf**: satu draf per supplier langganan. Draf belum diajukan; periksa dulu.

### Tren

Menu **Tren** menampilkan barang keluar selama 12 bulan terakhir: barang yang paling sering keluar, dan grafik per bulan, rata-rata, serta perkiraan habis untuk satu barang. Transaksi batal dan peminjaman tidak dihitung.

### Lampiran nota atau foto

Pengajuan beli dan barang masuk bisa diberi lampiran: JPEG, PNG, WebP, atau PDF, paling banyak 3 file, masing-masing 5 MB. Foto yang lebih besar diperkecil otomatis.

### Barang bernomor seri

Di halaman barang, kartu **Unit dan nomor seri** > **Lacak per nomor seri**, lalu isi satu nomor seri untuk tiap stok yang ada. Sesudah itu:

- Barang masuk dan terima pembelian meminta nomor seri unit baru (dan boleh tanggal akhir garansi).
- Barang keluar dan penyerahan pinjaman meminta Anda memilih unitnya. Pengembalian dicatat per unit: Baik, Rusak, Hilang, atau belum kembali.
- **Penyesuaian stok** dan **Hitung Stok** tidak dipakai untuk barang ini; ubah status unitnya di halaman barang.
- Garansi yang habis dalam 30 hari ditandai.
- Staff hanya melihat nomor seri unit yang ada di pinjamannya sendiri.

**Penting:** EZI Desktop versi lama tidak bisa mengisi nomor seri. Pastikan PC yang memakai EZI Desktop sudah 1.3.2 sebelum menandai barang pertama.

## 11. Baru di versi 1.4.0

- **Reset password** mengeluarkan pengguna itu dari semua perangkat. Kalau Admin mereset password sendiri, perangkat yang sedang dipakai tetap masuk.
- **Ganti password** mengeluarkan akun itu dari perangkat lain.
- **Batas login salah** kini juga berlaku untuk percobaan yang dikirim bersamaan.
- **Nama barang** tidak bisa sama dalam satu area, juga lewat form tambah dan ubah. Barang kembar yang sudah ada tetap bisa diubah selama nama dan areanya tidak diganti.
- **Tanggal** barang masuk, barang keluar, dan penyesuaian tidak boleh sesudah hari ini.
- **Backup** otomatis disimpan 14 terbaru, terpisah dari 14 backup lain (bagian 1). Ruang disk yang dipakai bisa sampai dua kali lipat.
