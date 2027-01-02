# Cek Gudang Cafe

Aplikasi web responsif untuk cek stok gudang cafe berdasarkan `prd.md`.

## Cara Menjalankan

Mode backend lokal:

```bash
npm install
npm start
```

Lalu buka `http://localhost:3000`.

Login dan data operasional membutuhkan backend; membuka `index.html` langsung hanya menampilkan UI tanpa login aktif.

## Database SQLite / Turso

Backend memakai `@libsql/client`.

Mode lokal default:

```text
file:data/cekgudang.db
```

Untuk deploy ke Turso, set environment berikut di hosting:

```text
TURSO_DATABASE_URL=libsql://your-database-name-your-org.turso.io
TURSO_AUTH_TOKEN=your-turso-auth-token
SESSION_SECRET=nilai-random-panjang
ADMIN_PASSWORD=password-admin-kuat
ACCOUNTANT_PASSWORD=password-akuntan-kuat
STAFF_PASSWORD=password-staff-kuat
```

Pada development, jika `TURSO_DATABASE_URL` tidak diisi, server memakai SQLite lokal di `data/cekgudang.db`.
Saat `NODE_ENV=production`, `TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN`, dan `SESSION_SECRET` wajib diisi. Ketiga password awal hanya diperlukan untuk membuat akun pada database kosong. Sesi login disimpan dalam cookie `HttpOnly` dan berakhir setelah 6 jam.
Setiap penyimpanan state memakai revision check. Jika data sudah berubah di browser lain, penyimpanan ditolak dan data terbaru dimuat agar perubahan lama tidak menimpa data baru.

### Penyimpanan dan pemulihan input

- Browser mengirim perubahan lewat POST ke `/api/products`, `/api/transactions`, `/api/purchases` atau `/api/import`. Edit barang memakai `PATCH /api/products/:id`. PUT seluruh state ditolak. Muat ulang tab lama sebelum mulai input.
- Server mencatat ID permintaan di tabel `receipts` dalam transaksi yang sama dengan perubahan stok dan revisi. Jika respons hilang, browser mencoba sekali lagi. Bila status masih belum pasti, kirim ulang input yang sama tanpa menutup tab. Setelah refresh, periksa riwayat sebelum mengulangi transaksi.
- Saat sesi berakhir, input dan keranjang disimpan di memori tab hingga login kembali dengan akun dan peran yang sama. Logout manual, refresh, pindah akun, atau menutup tab menghapus draf.
- Admin melihat semua belanja, Akuntan hanya miliknya sendiri, Staff tidak menerima data belanja. Nama barang nonaktif tetap dicadangkan untuk menjaga histori.
- `npm test` menjalankan regresi dan tes API dengan SQLite terisolasi. `npm run test:ui` memakai Chrome dan Playwright Core lokal di `node_modules/.ui-check/node_modules`.

### API pembacaan

Semua endpoint berikut membutuhkan sesi aktif. Respons menyertakan revisi dan identitas pemilik sesi. Setelah penulisan, server mengembalikan nomor revisi. Browser memuat ulang data yang diperlukan untuk tampilan berikutnya.

| Endpoint | Data |
|---|---|
| `GET /api/stocks` | Master, lokasi, stok, pengguna tanpa password, dan harga terakhir sesuai peran. GET /api/state menjadi alias data stok tanpa histori. |
| `GET /api/dashboard` | Jumlah transaksi masuk dan keluar serta lima transaksi terbaru. |
| `GET /api/history?page=2` | Sembilan transaksi per halaman beserta seluruh barisnya, diurutkan dari transaksi terbaru saat memilih halaman. |
| `GET /api/history?productId=1&period=month&page=1` | Sembilan pergerakan barang dalam 30 hari terakhir. Tanpa period, semua tanggal dapat ditelusuri. |
| `GET /api/purchases` | Catatan dan item belanja saat membuka menu Belanja. Admin dapat membaca semuanya, Akuntan hanya miliknya sendiri. Staff menerima HTTP 403. |

Uji beban lokal di `test/p0.js` memakai data sintetis dalam SQLite sementara. Tes membandingkan 1.000 dan 25.000 transaksi dengan satu baris per transaksi tambahan. Waktu baca adalah median lima permintaan HTTP lokal per endpoint. Waktu tulis mengukur satu transaksi masuk per ukuran. Angka ini bergantung pada komputer dan beban saat tes.

## Manajemen pengguna

Admin membuka menu **Pengguna** untuk tambah atau edit akun, mengatur role, reset password (10–128 karakter), mengaktifkan atau menonaktifkan akun, dan mengakhiri semua sesi. Minimal satu Admin harus tetap aktif. Perubahan username, role, status atau password mengakhiri sesi lama pada permintaan berikutnya. Login ulang setelah migrasi pertama. Tanpa SESSION_SECRET di lokal, sesi berakhir saat server dimulai ulang.

Database menjadi sumber data akun. Perubahan variabel password awal tidak mereset akun yang sudah ada. Inisialisasi menambahkan kolom active dan session_version serta tabel user_events. Akun lama dipertahankan, termasuk ID dan referensi transaksi. Sebelum deploy, periksa bahwa database memiliki Admin dengan password yang diketahui dan buat cadangan. Gunakan menu Pengguna untuk memastikan perubahan tercatat. Riwayat login berhasil dan audit hanya tersedia sejak fitur ini diaktifkan.

## Akun Login Development Lokal (database baru)

- Admin: `erando23` / `erando23`
- Akuntan: `vivi` / `vivi2468`
- Staff: `lusi` / `lusi1357`

Password development di atas tidak dipakai pada production ketika environment password sudah diisi.

## Deploy Docker

Salin `.env.example` menjadi `.env`, isi seluruh secret dan kredensial Turso, lalu jalankan:

```bash
docker build -t cekgudang .
docker run --env-file .env -p 3000:3000 cekgudang
```

Health check tersedia di `GET /health` dan memeriksa koneksi database.
Dengan server berjalan, integration smoke test dapat dijalankan melalui `npm run test:integration`.
Server hanya melayani aset frontend yang diizinkan; source, database, env, dan file deployment selalu `404`. Login dibatasi 10 kegagalan per username/IP dalam 15 menit, dan setiap perubahan state divalidasi berdasarkan operasi serta role pengguna.

## Fitur Tahap 1-6

- Login role Admin, Staff, dan Akuntan.
- Dashboard total barang, low stock, dan transaksi terbaru.
- Master Data dengan tambah barang single item untuk Admin dan Akuntan.
- Admin dapat nonaktifkan barang dan import Excel.
- Staff membuka Barang Masuk, Barang Keluar, dan Stok Opname saat ditugaskan pada sesi berjalan.
- Akuntan dapat mengakses semua halaman kecuali Pengguna, bulk input Excel dan Dashboard Belanja.
- Barang Masuk multi-item dalam satu ID transaksi.
- Barang Keluar multi-item dengan validasi stok cukup.
- Riwayat transaksi per card dan histori per barang 30 hari terakhir.
- Share transaksi dan stok ke WhatsApp.
- Setiap barang hanya boleh berada di satu lokasi penyimpanan.
- Modul Belanja untuk catatan pengeluaran harian per outlet tanpa mengubah stok.
- Dashboard akuntansi Admin berisi total harian, bulanan, tren 7 hari, top outlet, dan top item.
- Harga beli terakhir barang dihitung dari catatan belanja yang terhubung ke master barang.

## Fitur Tahap 7-9

- UI dipoles menjadi dashboard SaaS dark futuristik dengan glassmorphism, neon teal/green, noise texture halus, dan motion CSS.
- Halaman Master Data dibuat data-first: tabel stok tampil sebagai fokus utama.
- Form tambah barang dipindahkan ke modal dari tombol `Tambah Barang`.
- Staff dapat mencatat barang masuk dan keluar untuk barang yang tersedia. Staff tidak dapat menambah barang, membuka master barang, atau melihat riwayat transaksi.
- Role Admin tetap dapat import Excel dan nonaktifkan barang.
- Layout responsif untuk desktop dan mobile.

## Tahap 10 - MVP 1 dan MVP 2

MVP 1 Fondasi Aplikasi:

- Struktur aplikasi web siap pakai melalui `index.html`, `styles.css`, dan `app.js`.
- Login sederhana untuk Admin, Staff, dan Akuntan.
- Seed lokasi awal: Gudang Utama, Freezer A, Freezer B, Freezer C, Dapur Produksi, SUGI Ramen, dan Garam Resto.
- Data awal tersimpan di `localStorage` browser saat memakai mode file statis.
- Backend lokal tersedia melalui `server.js` dan menyimpan data ke SQLite/libSQL `data/cekgudang.db`.

MVP 2 Master Data & Stok:

- Daftar barang dengan kolom nama barang, jumlah, min stok, lokasi, dan status.
- Tambah barang single item oleh Admin dan Akuntan.
- Edit barang hanya Admin.
- Nonaktifkan barang hanya Admin.
- Import Excel hanya Admin.
- Filter low stock.
- Satu barang hanya boleh berada di satu lokasi penyimpanan.

MVP 3 Barang Masuk:

- Input barang masuk multi-item dalam satu transaksi.
- Validasi jumlah lebih dari 0.
- Validasi barang hanya bisa masuk ke lokasi penyimpanannya.
- Dropdown barang difilter berdasarkan lokasi yang dipilih.
- Konfirmasi sebelum transaksi disimpan.

MVP 4 Barang Keluar:

- Input barang keluar multi-item dalam satu transaksi.
- Validasi barang hanya bisa keluar dari lokasi penyimpanannya.
- Dropdown barang difilter berdasarkan lokasi asal yang dipilih.
- Validasi stok tidak boleh minus.
- Konfirmasi sebelum transaksi disimpan.

MVP 5 Riwayat & WhatsApp:

- Riwayat transaksi tampil per ID transaksi dalam card.
- Histori per barang untuk 30 hari terakhir.
- Share transaksi ke WhatsApp.
- Share stok ke WhatsApp berdasarkan lokasi asli barang.

MVP 6 Import Excel:

- Admin dapat download template Excel master data.
- Admin dapat upload file Excel `.xlsx` master data.
- Sistem menampilkan preview sebelum import.
- Validasi nama/satuan kosong, min stok invalid, lokasi tidak ada, dan duplikat.
- Hanya baris valid yang dapat diimport.

MVP 7 Polishing:

- UI dark SaaS responsif.
- Empty state untuk data kosong.
- Toast feedback untuk aksi penting.
- Tombol disabled untuk import invalid.
- Pembatasan role Admin, Staff, dan Akuntan di halaman dan fitur sensitif.

## Import Data

Admin dapat download template dari tombol `Download Template` di halaman Master Data. File template berformat `.xlsx` dengan sheet `Template Barang` dan kolom berikut:

```text
Nama Barang | Satuan | Min Stok | Stok Saat Ini | Lokasi
Saus Tare   | liter  | 5        | 12             | Gudang Utama
Nori        | pack   | 10       | 25             | Freezer A
```

Jika kolom lokasi kosong, barang otomatis masuk ke lokasi penyimpanan pertama.

## Catatan Implementasi

Versi backend saat ini memakai Node.js + `@libsql/client`. Lokal memakai SQLite/libSQL file `data/cekgudang.db`; production dapat memakai Turso dengan `TURSO_DATABASE_URL` dan `TURSO_AUTH_TOKEN`.

## Sinkronisasi dan pemulihan transaksi

Aplikasi memeriksa `GET /api/revision` setiap 15 detik di formulir transaksi dan 30 detik di halaman lain yang menyinkronkan stok. Setelah satu menit tanpa aktivitas, interval menjadi 60 detik. Pemeriksaan berhenti saat tab tersembunyi. Kalender operasional dan jam laporan menggunakan WIB. Riwayat dan stok harus memiliki revisi yang sama. Riwayat berisi maksimal sembilan entri per halaman. Permintaan melewati batas akan menampilkan halaman terakhir.

Draf disimpan di sessionStorage per tab, akun dan sesi. Setiap modul memiliki keranjang dan kolom sendiri. Saat status simpan belum pasti, pertahankan tab dan gunakan tombol pemeriksaan atau muat ulang. Aplikasi mengirim ulang isi dan ID asli. Server memeriksa receipt sebelum memeriksa revisi. Selesaikan penyimpanan sebelum keluar atau menutup tab.

## Struktur dan rilis

- `frontend/core` mengelola sesi, data, API, navigasi, sinkronisasi dan draf. Fitur dan komponen berada di `frontend/features` dan `frontend/components`.
- `assets.js` merangkai skrip klasik dan CSS saat server mulai. Urutan pemuatan penting karena fungsi masih berbagi state. Mulai ulang server setelah mengubah sumber. Modul ES `/policy.js` memisahkan aturan konflik, perhitungan total, dan jadwal sinkronisasi dari tampilan.
- `backend` berisi koneksi database, autentikasi, migrasi, transaksi, belanja dan impor. Kueri baca ada di `inventory.js`.
- Gunakan Chrome dan instal Playwright Core dengan `npm install --prefix node_modules/.ui-check playwright-core`. Jalankan `npm run verify` untuk tes API dan UI dengan SQLite sementara. Setelah commit, `npm run deploy` menjalankan verifikasi sebelum push main ke GitHub. Push langsung melewati pemeriksaan lokal ini.
- Setelah Vercel Ready, jalankan `node test/p0.js --live`. Browser hanya membaca aset publik dari cravora.web.id. Seluruh permintaan API browser diarahkan ke server lokal untuk pengujian dan metode selain GET diblokir pada halaman live.

## Stok opname massal

1. Admin membuka **Stok → Stok Opname → Buat opname**, memilih satu atau beberapa gudang dan petugas, lalu menyimpan sesi. Pilih semua gudang untuk pemeriksaan menyeluruh. Draft belum mengunci stok.
2. Tekan **Mulai opname** saat gudang siap berhenti menerima dan mengeluarkan barang. Sistem mencatat saldo semua barang aktif, termasuk stok nol. Transaksi, impor dan perubahan master yang menyentuh gudang terkunci ditolak seluruhnya. Pisahkan transaksi gudang lain agar tetap bisa disimpan.
3. Staff yang ditugaskan membuka sesi dan mengisi hasil fisik tanpa melihat saldo sistem. Angka 0 berarti kosong. Kolom kosong berarti belum diperiksa. Tunggu pesan **Draft tersimpan** sebelum menutup. Selama penghitungan, pemeriksaan, dan hitung ulang, hanya Admin dapat melihat saldo sistem, rincian pergerakan dan laporan lama untuk gudang terkunci. Pembatasan berlaku bagi seluruh Staff dan Akuntan. Akuntan tetap bisa memantau checklist. Setelah persetujuan atau pembatalan, akses kembali sesuai peran. Saat hitung ulang, hasil sebelumnya juga disembunyikan.
   - Saat kunci aktif, server mengirim pemberitahuan ke layar Staff dan Akuntan yang terhubung. Jika perangkat tersambung ke server lain, server tersebut memeriksa kunci bersama setiap detik. Perangkat yang terputus baru menerima perubahan setelah tersambung kembali.
   - Petugas dapat menghitung barang berbeda secara bersamaan. Tekan **Perbarui** untuk melihat hasil petugas lain sebelum menyerahkan sesi.
   - Jika dua petugas mengubah barang yang sama, hanya penyimpanan pertama yang diterima. Salin semua masukan yang belum tersimpan sebelum menekan **Perbarui**. Periksa hasil terbaru bersama petugas lain sebelum mengisi ulang.
4. Setelah semua barang diperiksa, tekan **Serahkan hasil**. Admin dapat memilih barang untuk dihitung ulang. Lengkapi alasan setiap selisih sebelum menyetujui. Persetujuan mencatat transaksi masuk atau keluar dan membuka kunci dalam satu proses. Pembatalan membuka kunci tanpa perubahan stok. Menutup halaman tidak membatalkan sesi.
5. Buka sesi selesai untuk melihat hasil. Admin dan Akuntan dapat mengunduh Excel. Akurasi adalah persentase jenis barang dengan hasil fisik sama dengan saldo awal. Staff hanya dapat melihat sesi yang ditugaskan.

Sebelum kembali ke versi aplikasi yang belum mendukung penguncian, selesaikan atau batalkan semua sesi berjalan.

## Kontrol data dan laporan

- Di Stok, pilih Edit untuk memperbaiki master. Bila admin lain menyimpan perubahan, periksa hasil penggabungan dan pilih nilai untuk setiap kolom yang bentrok. Konversi satuan memerlukan faktor positif dan alasan. Hasil stok harus bulat. Periksa minimum stok dalam satuan baru.
- Gunakan Edit → Sesuaikan stok fisik untuk mencatat hasil opname beserta alasan. Sistem mencatat selisih sebagai pergerakan masuk atau keluar. Jumlah pergerakan dashboard termasuk opname. Hanya barang bersaldo nol yang dapat diarsipkan. Pilih status Arsip untuk mengaktifkannya lagi.
- Riwayat per barang mencakup arsip. Transaksi baru menyimpan nama barang, satuan dan nama lokasi saat pencatatan. Untuk transaksi lama, nama mengikuti master jika belum tersedia dan satuan yang tidak diketahui ditandai.
- Satu nota memakai tanggal, outlet, jenis dan catatan yang tampil saat dikonfirmasi. Laporan memakai sembilan nota per halaman. Filter pencarian dan outlet hanya berlaku untuk daftar. Ringkasan dan grafik memakai periode dashboard. Akuntan hanya melihat nota miliknya.
- Pembaruan skema otomatis menambahkan indeks, tabel versi, riwayat master, alasan opname, dan tabel rincian historis dengan trigger untuk baris baru. Tidak ada pengisian ulang riwayat lama. Simpan cadangan sebelum migrasi. Jika aplikasi perlu dikembalikan ke versi sebelumnya, pertahankan tabel tambahan dan data transaksi.
- Respons JSON menyediakan `Server-Timing` dan `Content-Length`. Jalankan `npm run test:load` untuk 100.000 transaksi dan 10.000 nota sintetis. `npm run verify` juga menguji dua sesi admin, pergantian kalender, penyimpanan penuh, konversi dan kedua tema pada sembilan ukuran layar Chrome.
