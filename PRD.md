# PRD: desk panel live untuk Mac, Windows, dan Linux

Status: v0.3 · 22 Desember 2026. Disesuaikan dengan kode yang ada. Fitur yang belum dibuat ada di bagian 10. Aplikasi Android dan iPhone (10.1) sudah ada kodenya.

## 1. Ringkasan

Panel kecil di tengah atas layar yang selalu berada di atas jendela lain. Di Mac panel ini adalah widget Übersicht, sedangkan di Windows dan Linux berupa app Tauri. Panel menampilkan tiga hal secara live:

1. **Sesi AI coding yang sedang berjalan**, yaitu Claude Code, Gemini CLI, dan Codex CLI. Kalau AI meminta izin (misalnya ingin menjalankan perintah atau mengubah file), pengguna bisa langsung menekan **Izinkan** atau **Tolak** dari panel.
2. **Kondisi komputer**: CPU, RAM, disk, network, baterai, dan lagu yang diputar.
3. **Info harian dan kerja**: sisa kuota AI, status CI, jadwal salat, agenda berikutnya, dan timer fokus (lihat 5.7).

Panel ini ditemani maskot kucing roti bernama **Tawar** yang bereaksi terhadap kondisi komputer dan sesi AI.

Inspirasi: [PhoneBox](https://github.com/ersinkoc/phonebox) untuk panel datanya, dan [Coucou](https://github.com/louis-cfm/coucou) untuk maskot yang terasa hidup serta approval sesi AI. Dibangun di atas [Übersicht](https://tracesof.net/uebersicht/).

## 2. Masalah dan tujuan

**Masalah:**
- AI coding agent sering berhenti karena menunggu izin, sementara pengguna sedang berada di jendela lain. Waktu terbuang sampai pengguna sadar dan kembali ke terminal.
- Kalau ada beberapa sesi di beberapa terminal, sulit melihat mana yang sedang bekerja, mana yang menunggu, dan mana yang sudah selesai.
- Untuk melihat CPU, RAM, atau lagu, pengguna harus membuka Activity Monitor atau menu bar.

**Tujuan:**
- Semua sesi AI yang aktif terlihat sekilas di desktop, lengkap dengan statusnya.
- Permintaan izin dari AI bisa dijawab dari panel tanpa pindah ke terminal, dengan aman.
- Kondisi komputer terlihat live tiap detik.
- Tampilannya menyenangkan dan punya karakter, serta ringan.

**Bukan tujuan v1:**
- Widget resmi macOS (WidgetKit) atau Notification Center.
- Panel di iPad atau browser. Aplikasi HP dibuat setelah v1 (lihat 10.1).
- Chat dengan AI atau mengetik prompt dari panel.
- ChatGPT app atau Gemini web. Yang didukung hanya agent CLI di terminal.
- Akun, cloud, atau sinkronisasi.

## 3. Pengguna

Developer yang bekerja lama di depan komputer dan menjalankan satu atau lebih AI coding agent (Claude Code, Gemini CLI, Codex CLI) sekaligus sambil mengerjakan hal lain.

## 4. Arsitektur

### 4.1 Komponen

| Komponen | Tugas | Teknologi |
|---|---|---|
| Widget | Tampilan panel, maskot, tombol Izinkan/Tolak | Übersicht, JSX + CSS |
| `panel.sh` | Ambil data Mac dan state sesi AI, cetak satu baris JSON tiap detik | `bash` + perintah bawaan macOS + `curl` |
| Bridge | Server lokal kecil yang mencatat sesi AI dan menahan permintaan izin sampai dijawab | Node.js tanpa dependensi npm, jalan sebagai LaunchAgent |
| `desk-hook` | Script yang dipanggil oleh hooks Claude Code, Gemini CLI, dan Codex CLI, lalu meneruskan event ke bridge | `bash` + `curl` (start lebih cepat dari Node) |
| Jendela melayang (Mac) | Menampilkan widget yang sama di atas semua jendela, karena Übersicht hanya bisa menggambar di lapisan desktop | Swift (AppKit + WKWebView), memuat server lokal Übersicht |
| App desktop (Windows, Linux) | Menjalankan widget yang sama dalam jendela sendiri, membaca data komputer, dan menjalankan bridge | Tauri v2 (Rust + React) |
| Aplikasi HP (Android, iPhone) | Menampilkan widget yang sama di HP lewat WiFi yang sama (lihat 10.1) | Tauri v2 (Rust + React) |
| Installer | Memasang hooks ke config masing-masing agent, dengan backup dan uninstall | `bash` di Mac. Di Windows dan Linux berupa file `.exe`, `.deb`, `.rpm`, atau `.AppImage`; app menyiapkan bridge dan bertanya sebelum memasang hooks |

### 4.2 Alur data

```
Claude Code / Gemini CLI / Codex CLI
        │  hook event (JSON lewat stdin)
        ▼
   desk-hook ──POST──▶ bridge (127.0.0.1) ◀──GET state── panel.sh ──▶ widget
        ▲                    ▲                                          │
        │ keputusan          └──────────POST keputusan (curl)───────────┘
        │ (allow / deny)                       saat tombol diklik
```

1. **Event status** (sesi mulai, tool dipakai, selesai): `desk-hook` mengirim event ke bridge lalu langsung keluar. Kalau bridge mati, hook tetap keluar normal dalam waktu kurang dari 1 detik dan **tidak boleh mengganggu agent**.
2. **Permintaan izin**: `desk-hook` mengirim permintaan ke bridge lalu **menunggu keputusan dari panel tanpa batas waktu**. Kalau dijawab, keputusan dikembalikan ke agent. Hook hanya keluar tanpa keputusan (sehingga agent menampilkan prompt biasa di terminal) kalau panel atau bridge tidak bisa menjawab, lihat aturan di 5.2.
3. **Panel**: `panel.sh` mengambil state dari bridge tiap detik dan menggabungkannya dengan data Mac dalam satu JSON.
4. **Tombol**: widget menjalankan `curl` (lewat fungsi `run` Übersicht) untuk mengirim keputusan ke bridge.

### 4.3 Hooks per agent

| Agent | Status sesi | Approval dari panel | Catatan |
|---|---|---|---|
| Claude Code | `SessionStart`, `UserPromptSubmit`, `PreToolUse`, `Stop`, `SessionEnd`, `Notification` | `PermissionRequest` dengan `behavior: "allow"` atau `"deny"` | Didukung resmi. Aturan *deny* di setting Claude tetap menang atas hook |
| Gemini CLI | `SessionStart`, `BeforeAgent`, `BeforeTool`, `Notification`, `AfterAgent`, `SessionEnd` | Tidak ada. Hook `Notification` (`ToolPermission`) hanya untuk observasi, dan `BeforeTool` hanya bisa menolak atau memaksa prompt; jawaban `allow` diabaikan (dicek di dokumentasi dan source Gemini CLI, 22 Desember 2026) | Hanya status; panel menampilkan "minta izin di terminal". Melonggarkan policy Gemini supaya panel jadi satu-satunya penjaga ditolak, karena perintah akan jalan tanpa izin kalau hook gagal |
| Codex CLI | `SessionStart`, `UserPromptSubmit`, `PreToolUse`, `PermissionRequest`, `Stop`, `SessionEnd` di `~/.codex/hooks.json` | `PermissionRequest`, format sama dengan Claude Code (`hookSpecificOutput.decision.behavior`) | Hooks baru harus di-*trust* pengguna lewat `/hooks` di Codex. `timeout` dalam detik |

Lokasi config yang diubah installer: `~/.claude/settings.json`, `~/.gemini/settings.json`, `~/.codex/hooks.json`.

### 4.4 Struktur folder

```
desk-panel/
  widget/desk-panel.widget/
    index.jsx       # tampilan, state, daftar sesi, kartu izin
    lib/            # maskot, logika, teks dua bahasa, dan tiap bagian panel
    panel.sh        # data Mac + state bridge → JSON
    decide.sh       # kirim jawaban tombol ke bridge
    settings.sh     # kirim pengaturan, timer fokus, dan adzan ke bridge
    media.sh        # baca dan kontrol pemutar musik
    focus.sh        # buka terminal tempat sesi berjalan
  bridge/
    server.js       # bridge lokal
    quota.js        # sisa kuota Claude dan Codex
    ci.js           # status GitHub Actions dan GitLab
    prayer.js       # hitung jadwal salat
    settings.js     # pengaturan pengguna
    phone.js        # listener terpisah untuk HP, pairing, dan token
    cert.js         # sertifikat TLS untuk listener HP
    qr.js           # gambar kode QR
    desk-hook       # dipanggil oleh hooks agent (bash + curl)
    desk-hook.js    # versi Node.js untuk Windows dan Linux
    agent-config.js # tambah/hapus hooks di config Claude, Codex, dan Gemini
  floater/          # jendela melayang Mac (Swift)
  desktop/          # app Tauri dan installer untuk Windows dan Linux
  mobile/           # aplikasi HP (Tauri, Android dan iPhone)
  tests/            # node --test
  install.sh        # pasang semuanya di Mac (dengan backup)
  uninstall.sh      # hapus hooks, widget, dan LaunchAgent
```

## 5. Fitur v1

### 5.1 Sesi AI

Satu baris per sesi aktif, berisi:

| Kolom | Contoh |
|---|---|
| Agent | Badge teks "Claude", "Gemini", atau "Codex" dengan warna berbeda (tanpa logo resmi) |
| Proyek | Nama folder kerja, misalnya `desk-panel` |
| Status | Bekerja · Menunggu izin · Menunggu kamu · Selesai |
| Aktivitas terakhir | "Edit PRD.md", "Bash: npm test" |
| Durasi | Waktu sejak prompt terakhir, misalnya "3m 12d" |

Aturan:
- Sesi yang menunggu izin selalu di paling atas, lalu yang bekerja, lalu yang menunggu kamu, lalu yang selesai.
- Maksimal 4 baris. Sisanya ditulis "+2 sesi lain".
- Sesi selesai hilang setelah 5 menit. Sesi tanpa event selama 30 menit dianggap mati dan dihapus.
- Kalau tidak ada sesi, bagian ini diringkas menjadi satu baris "Tidak ada sesi AI".
- Klik baris sesi untuk membuka terminal tempat sesi itu berjalan. Di Mac, tab Terminal dan iTerm2 ikut dipilih. Di Windows dan Linux (X11) yang dibuka adalah jendelanya. Di Wayland tidak bisa, karena sistemnya tidak mengizinkan app mengangkat jendela app lain.

### 5.2 Konfirmasi izin dari panel

Saat ada permintaan izin, panel menampilkan kartu:

- Nama agent dan proyek.
- Apa yang diminta: nama tool dan isinya secara lengkap, misalnya perintah shell utuh atau path file yang akan diubah. Untuk perubahan file, baris yang ditambah dan dihapus ikut ditampilkan. Teks panjang dipotong dengan tombol "Lihat semua".
- Dua tombol utama: **Izinkan** dan **Tolak**, plus tautan kecil **Jawab di terminal** untuk mengembalikan permintaan ke prompt terminal.
- Lama menunggu ditampilkan, misalnya "Menunggu 4m 10d".
- Notifikasi sistem dikirim saat permintaan masuk (dengan suara pendek di Mac), supaya tidak terlewat. Kalau belum dijawab, notifikasi diulang tiap 5 menit.
- Kalau ada beberapa permintaan sekaligus, ditampilkan satu per satu dengan penanda "1 dari 3".

**Pertanyaan pilihan ganda.** Pertanyaan dari Claude Code (`AskUserQuestion`) tampil sebagai kartu dengan pilihan jawaban, termasuk yang boleh dipilih lebih dari satu. Tiap pertanyaan juga punya kolom untuk menulis jawaban sendiri. Persetujuan rencana (`ExitPlanMode`) dan pertanyaan yang ditulis AI sebagai teks biasa tetap dijawab di terminal.

**Tidak ada batas waktu.** Permintaan izin menunggu di panel sampai pengguna menjawab. Agar agent tidak macet selamanya, permintaan **dikembalikan ke terminal** (bukan diizinkan) hanya dalam kondisi berikut:
- Bridge tidak bisa dihubungi atau koneksinya terputus (misalnya bridge crash atau restart).
- Panel tidak aktif: bridge tidak menerima request dari `panel.sh` selama lebih dari 10 detik, misalnya karena Übersicht ditutup atau Mac sedang sleep.
- Pengguna menekan **Jawab di terminal**.
- Pengguna membatalkan dari terminal (misalnya `Esc` atau `Ctrl+C` di agent). Koneksi hook terputus, lalu kartunya hilang dari panel.

Aturan keamanan (wajib):
- **Tidak ada persetujuan otomatis.** Dalam kondisi apa pun selain tombol **Izinkan** atau **Kirim jawaban** (untuk pertanyaan), keputusan dikembalikan ke terminal, bukan diizinkan.
- Tidak ada tombol "Izinkan semua" atau "Selalu izinkan" di v1.
- Aturan *deny* di config agent tetap berlaku dan tidak bisa dilewati dari panel.
- Setiap keputusan dicatat di `~/.desk-panel/decisions.log` (waktu, agent, proyek, isi permintaan, keputusan).

### 5.3 Data komputer

Tabel ini berisi sumber data di Mac. Di Windows dan Linux data yang sama dibaca oleh app Tauri, dan lagu dibaca dari sesi media sistem.

| Data | Sumber | Catatan |
|---|---|---|
| Jam dan tanggal | JavaScript `Date` | Format 24 jam, bahasa Indonesia atau Inggris, ditambah tanggal Hijriah |
| CPU % | `ps -A -o %cpu` dibagi jumlah core | Perkiraan cepat, bukan rata-rata sampel |
| RAM terpakai / total | `vm_stat` + `sysctl hw.memsize` | Active + wired + compressed |
| Disk terpakai / total | `df -k /` | Volume utama |
| Network naik/turun | `netstat -ibn` pada interface default | Kecepatan dihitung dari selisih per detik |
| Baterai % dan status charging | `pmset -g batt` | Disembunyikan di Mac tanpa baterai |
| Lagu yang diputar | AppleScript ke Music, Spotify, dan YouTube di browser (Chrome, Arc, Brave, Dia, Safari) | Hanya dicek kalau app-nya sedang berjalan. Ada tombol putar/jeda, sebelumnya, dan berikutnya |

Tab **Aktivitas** menampilkan grafik 1 menit terakhir dan daftar aplikasi berjalan beserta pemakaian CPU dan RAM-nya.

### 5.4 Maskot: Tawar si kucing roti

**Referensi:** Mochi dari [Coucou](https://github.com/louis-cfm/coucou). Yang diambil adalah **cara maskot terasa hidup**, bukan wujudnya.

**Batas lisensi:** kode Coucou berlisensi MIT, tapi nama Coucou, karakter Mochi, ikon, dan suaranya dilindungi hak cipta (all rights reserved, lihat `LICENSE-ASSETS.md` di repo-nya). Tawar harus punya siluet, wajah, nama, dan warna sendiri.

Tawar digambar dengan kode (SVG + CSS), tanpa gambar, Lottie, atau Rive. Ukurannya sekitar 64×64 px.

**Wujud:**
- **Siluet:** irisan roti tawar. Bagian atas melengkung seperti kubah roti dan bagian bawah datar, dengan dua telinga segitiga kecil di puncak kubah. Ekor tipis mengintip dari sisi kanan.
- **Wajah:** mata kecil berupa titik atau garis (sengaja tidak besar, supaya beda dari Mochi), mulut kecil berbentuk "ω", dan pipi merona.
- **Warna:**

  | Bagian | Warna |
  |---|---|
  | Kulit roti | Cokelat keemasan `#C98A4B` |
  | Isi roti | Krem `#F6E3C1` |
  | Mata dan mulut | Cokelat tua `#3B2A20` |
  | Pipi | Merah muda `#F2A5A0` |

**Animasi dasar (selalu jalan):**
- Bernapas pelan: badan sedikit membesar dan mengecil.
- Berkedip acak tiap 3–7 detik.
- Mata mengikuti kursor selama kursor berada di atas panel.

**Ekspresi utama** (dicek berurutan, yang pertama cocok dipakai):

| Kondisi | Ekspresi |
|---|---|
| Ada AI yang menunggu izin | Mengangkat papan kecil bertanda "!" dan melompat-lompat kecil |
| CPU ≥ 85% | Panik: kulit roti gosong (lebih gelap) dan ada uap mengepul |
| Baterai < 20% dan tidak di-charge | Lapar: badan menipis dan melengkung lemas |
| Kuota AI terpakai ≥ 90% | Pusing: mata silang dan ada bintang berputar |
| Ada sesi AI yang sedang bekerja, atau timer fokus berjalan | Fokus: memakai kacamata kecil dan mengetik di laptop mini |
| Musik sedang diputar | Joget: memantul seperti adonan, dengan not balok kecil |
| Jam 23.00–05.00 | Ngantuk: badan merosot seperti roti roboh, ada "zzz" |
| CPU 50–84% | Sibuk: alis serius |
| Lainnya | Santai: senyum |

**Reaksi sesaat** (1–3 detik, lalu kembali ke ekspresi utama):

| Pemicu | Reaksi |
|---|---|
| Sesi AI selesai | Lompat senang |
| Permintaan izin dijawab | Mengangguk (diizinkan) atau menggeleng (ditolak) |
| Kursor masuk ke panel | Melambai |
| Diklik sekali | Kesal: badan gepeng sebentar, wajah cemberut |
| Diklik 3 kali dalam 1 detik | Pusing beberapa detik, ada bintang berputar |

Ketentuan:
- Animasi dimatikan kalau sistem mengaktifkan *Reduce motion* (`prefers-reduced-motion`). Ekspresi tetap berubah, hanya tanpa gerakan.
- Ekspresi dari CPU, baterai, dan musik baru berganti kalau kondisinya bertahan minimal 3 detik. Ekspresi "menunggu izin" langsung muncul tanpa jeda.
- Batasan Übersicht: kursor hanya bisa dilacak saat berada di atas widget, bukan di seluruh layar. Klik hanya sampai ke widget kalau interaksi Übersicht aktif.

### 5.5 Tampilan

- Kartu gelap semi-transparan dengan blur latar, sudut membulat, lebar sekitar 340 px.
- Panel selalu berada di atas jendela lain dan bisa digeser. Di Mac ini memakai jendela melayang (`FLOAT`), dan di Windows/Linux jendela app Tauri. Di Wayland panel mungkin tidak selalu di atas.
- Bagian atas berisi jam dan Tawar, lalu kartu izin kalau ada. Di bawahnya ada tiga tab: **Ringkasan**, **Aktivitas**, dan **Pengaturan**.
- Urutan tab Ringkasan: sesi AI, CI, sisa kuota, agenda dan timer fokus, jadwal salat, lalu data komputer.
- Posisi default di **tengah atas** desktop, tepat di bawah menu bar (dan di bawah notch pada MacBook ber-notch). Posisinya bisa diubah lewat satu konstanta.
- Supaya tidak banyak menutupi jendela lain, panel dibuat ringkas: lebar sekitar 340 px dan tinggi maksimal sekitar 40% layar. Kalau isinya lebih panjang, daftar sesi AI bisa di-scroll.
- **Mode minimal** (bisa dipilih lewat satu konstanta: `penuh` atau `minimal`):
  - Panel mengecil menjadi pil paling banyak tiga baris di bawah notch, berisi Tawar kecil (sekitar 40 px, ekspresinya tetap berubah), jam, dan maksimal 7 item yang dipilih pengguna di tab Pengaturan.
  - Pilihan itemnya: status sesi, kuota, CI, salat berikutnya, agenda, timer fokus, musik, CPU, RAM, disk, network, dan baterai.
  - Ringkasan sesi AI menampilkan satu hal terpenting saja, berurutan: "Bridge mati", "N butuh izin", "N bekerja", "N menunggu kamu", atau "Semua aman".
  - Pil membesar menjadi panel penuh saat kursor diarahkan ke panel, dan mengecil lagi 1,5 detik setelah kursor keluar.
  - Saat permintaan izin masuk atau adzan diputar, panel **tampil penuh** sampai dijawab atau selesai, kecuali pengguna mengecilkannya dengan tombol.
  - Contoh tampilannya ada di `preview/index.html` (tombol "Mode minimal").
- **Varian "menyatu dengan notch" (khusus Mac, mati secara default, dinyalakan di tab Pengaturan):** panel berwarna hitam pekat (`#000`) digambar mulai dari tepi atas layar, dengan sudut atas lurus dan sudut bawah membulat. Hasilnya terlihat seperti notch yang memanjang ke bawah, baik saat berupa pil maupun panel penuh.
  - Isi panel dimulai di bawah tinggi menu bar, supaya tidak tertutup notch.
  - Panel tergambar di atas menu bar, jadi item menu bar yang dekat ke tengah layar bisa tertutup. Lebar panel dijaga sekitar 340 px, dan panel tidak bisa digeser dalam mode ini.
  - Tinggi menu bar dibaca dari layar. Sudah dicek di MacBook tanpa notch, belum di MacBook ber-notch.
  - Contoh tampilannya ada di `preview/index.html` (tombol "Menyatu dengan notch").
- Angka memakai `font-variant-numeric: tabular-nums` supaya tidak goyang saat berubah.
- Bar tipis untuk CPU, RAM, dan disk. Warnanya netral, berubah kuning di atas 70% dan merah di atas 90%.
- Tombol Izinkan dan Tolak minimal 32 px tingginya, dengan warna dan label teks yang jelas berbeda (tidak hanya dibedakan warna).
- Label memakai huruf kapital hanya di awal kalimat, contoh "Sedang diputar".

### 5.6 State khusus

| Kondisi | Yang tampil |
|---|---|
| Detik pertama (belum ada data) | Kerangka panel, Tawar santai |
| Script gagal atau output rusak | Pesan singkat "Data tidak terbaca", Tawar pusing |
| Bridge mati | Bagian sesi AI menampilkan "Bridge tidak berjalan". Data Mac tetap tampil |
| AI bertanya pilihan ganda | Claude Code: kartu pertanyaan di panel (lihat 5.2) |
| AI menunggu jawaban yang tidak bisa diberikan dari panel | Baris sesi berstatus "Menunggu kamu" dengan petunjuk "Jawab di terminal" |
| Permintaan izin dikembalikan ke terminal | Kartu hilang, baris sesi menampilkan "Dijawab di terminal" |
| Tidak ada baterai | Baris baterai disembunyikan |
| Tidak ada lagu | Baris musik disembunyikan |
| Tidak ada koneksi network | Network menampilkan "Offline" |

### 5.7 Info harian dan kerja

| Fitur | Isi | Batasan |
|---|---|---|
| Sisa kuota | Pemakaian dan waktu isi ulang kuota Claude dan Codex | Kuota Gemini belum ada, karena Gemini CLI tidak mencatatnya |
| CI | Status GitHub Actions dan pipeline GitLab dari repo milik pengguna, repo sesi AI yang aktif, dan repo tambahan. Ada notifikasi saat run lulus atau gagal | Hanya baca. GitHub bisa memakai login `gh`, sedangkan GitLab butuh token |
| Jadwal salat | Waktu salat hari ini dihitung lokal dengan parameter Kemenag, adzan, serta hitung mundur imsak dan buka puasa saat Ramadan | Bisa dimatikan di Pengaturan: jadwal, adzan, notifikasi, dan tanggal Hijriah hilang dari komputer dan HP. Suara adzan disediakan pengguna. Lokasi otomatis hanya di Mac |
| Agenda | Acara kalender berikutnya dalam 12 jam | Hanya di Mac |
| Timer fokus | Fokus 25 menit lalu istirahat 5 menit, dengan notifikasi | Durasinya belum bisa diubah dari panel |
| Pengaturan | Bahasa Indonesia/Inggris, jadwal salat, adzan, isi pil, token CI, dan akses dari HP | Lokasi manual dan repo tambahan diatur di `~/.desk-panel/settings.json` |

## 6. Keamanan

Bridge bisa menyetujui perintah yang dijalankan AI di komputer pengguna, jadi bagian ini wajib.

- Bridge hanya mendengarkan di `127.0.0.1`, tidak pernah di jaringan. Aplikasi HP memakai listener terpisah yang mati secara default, dengan aturan sendiri (lihat 10.1).
- Setiap request ke bridge wajib membawa token acak yang dibuat saat instalasi dan disimpan di `~/.desk-panel/token` (izin file `600`).
- Bridge **menolak semua request yang punya header `Origin`**. Browser selalu mengirim header ini, sehingga website jahat tidak bisa mengirim persetujuan ke bridge lewat browser. Widget dan hooks memakai `curl` atau Node, yang tidak mengirim `Origin`.
- Tidak ada persetujuan otomatis dalam kondisi apa pun (lihat 5.2).
- Token login Claude Code hanya dibaca untuk mengecek kuota, hanya dikirim ke `api.anthropic.com`, dan tidak disimpan atau dicatat di log.
- Token CI yang diisi pengguna disimpan di `~/.desk-panel/settings.json` (izin file `600`), hanya dikirim ke host masing-masing, dan tidak pernah ditampilkan lagi di panel.
- Installer menampilkan perubahan config sebelum menulis, membuat backup, dan `uninstall.sh` mengembalikan semuanya. Di Windows dan Linux, app menanyakannya lewat dialog dengan tombol bawaan **Nanti**, dan hooks dilepas dari menu tray.

## 7. Kebutuhan non-fungsional

- Data komputer di-refresh tiap 1 detik. `panel.sh` selesai dalam waktu kurang dari 200 ms.
- Overhead panel dan bridge kurang dari 2% CPU secara rata-rata.
- Hook event status menambah jeda kurang dari 100 ms ke agent.
- Internet hanya dipakai bridge untuk kuota Claude (tiap 5 menit) dan CI (tiap 1 menit), dan oleh layanan lokasi macOS. Fitur lain tetap jalan tanpa internet.
- Tidak butuh hak admin.
- Dependensi di Mac: Übersicht, Node.js, dan compiler Swift. Di Windows dan Linux: hanya Node.js. Bridge tidak memakai paket npm.
- Izin macOS yang diminta: **Automation** untuk pemutar musik dan browser, **Location Services** untuk jadwal salat, **Calendars** untuk agenda, dan akses Keychain untuk kuota Claude. Kalau salah satunya ditolak, fitur lain tetap jalan.

## 8. Kriteria selesai v1

Fitur untuk kriteria ini sudah ada di kode, tetapi daftar ini belum diuji ulang secara menyeluruh.

1. Widget muncul di desktop setelah `install.sh` dijalankan dan folder widget disalin ke folder widget Übersicht.
2. Semua angka data Mac berubah tiap detik dan sesuai dengan Activity Monitor (selisih wajar).
3. Menjalankan Claude Code di dua terminal menampilkan dua baris sesi dengan status yang benar.
4. Saat Claude Code meminta izin menjalankan perintah, kartu izin muncul dalam 1 detik. Menekan **Izinkan** membuat perintah jalan, dan menekan **Tolak** membuatnya dibatalkan.
5. Kartu izin yang dibiarkan 30 menit tetap menunggu, dan perintah **tidak** jalan sendiri. Menutup Übersicht atau mematikan bridge saat kartu menunggu membuat prompt muncul di terminal dalam waktu kurang dari 15 detik.
6. Mematikan bridge tidak membuat Claude Code melambat atau error.
7. Request ke bridge dari browser (dengan header `Origin`) atau tanpa token ditolak.
8. Tawar menunjukkan ekspresi "menunggu izin" saat ada permintaan, dan lompat senang saat sesi selesai.
9. Output `panel.sh` selalu berupa JSON yang valid (dicek dengan `JSON.parse`).
10. `uninstall.sh` mengembalikan config Claude, Gemini, dan Codex persis seperti sebelum instalasi.

## 9. Tahapan

Kode untuk tahap 1–4 sudah ada. Approval dari panel berlaku untuk Claude Code dan Codex CLI, sedangkan Gemini CLI hanya status. App Windows dan Linux ditambahkan setelahnya dan belum diuji di komputer sungguhan.

| Tahap | Isi | Hasil |
|---|---|---|
| 0. Uji coba | Prototipe kecil untuk memastikan: (a) perilaku hooks tiap agent, yaitu apakah prompt terminal tertahan saat hook menunggu, berapa batas waktu hook, dan format keputusan Gemini dan Codex; (b) apakah widget Übersicht hitam di `top: 0` terlihat di belakang menu bar transparan dan menyambung dengan notch, termasuk saat "Reduce transparency" aktif dan dengan setting tampilan menu bar yang berbeda | Tabel 4.3 terkonfirmasi atau direvisi, dan keputusan memakai varian notch atau tidak |
| 1. Panel dasar | Data Mac + Tawar + tampilan | Widget jalan tanpa fitur AI |
| 2. Claude Code | Bridge, `desk-hook`, installer, daftar sesi, kartu izin | Kriteria 3–8 dan 10 terpenuhi untuk Claude Code |
| 3. Gemini CLI | Hooks Gemini | Status sesi, dan approval kalau tahap 0 membuktikannya bisa |
| 4. Codex CLI | Hooks Codex | Status sesi, dan approval kalau tahap 0 membuktikannya bisa |

## 10. Rencana lanjutan (setelah v1)

Belum dibuat:

- Pilihan tema terang.
- Baju musiman untuk Tawar.
- Klik di panel untuk membuka Activity Monitor.
- Kuota Gemini, kalau Gemini CLI nanti menyediakan datanya.
- Pengujian app dan installer Windows/Linux di komputer sungguhan, serta tanda tangan digital untuk installer Windows.
- Pengujian di iPhone sungguhan, notifikasi latar belakang, dan distribusi TestFlight atau App Store untuk iPhone (lihat 10.1).

### 10.1 Aplikasi mobile (WiFi lokal)

Aplikasi pendamping di HP untuk memantau dan mengendalikan panel di komputer. Semuanya lokal: tanpa server, akun, atau cloud.

Status: tahap 1–3 sudah ada kodenya untuk Android, di folder `mobile/`. Sudah diuji di satu HP (Android 13, 23 Desember 2026): pairing, kartu izin, jawaban yang diketik, timer fokus, dan tersambung lagi setelah terputus. Tombol musik belum diuji di HP. Tahap 4 (iPhone) sudah ada kodenya, tetapi belum diuji di iPhone sungguhan.

**Alur menyambungkan:**
1. Pengguna menyalakan **Akses dari HP** di tab Pengaturan, lalu memilih **Sambungkan HP**. Desktop menampilkan QR yang berlaku 2 menit.
2. Pengguna membuka aplikasi di HP dan memindai QR itu. HP dan komputer harus berada di WiFi yang sama.
3. HP menukar kode dari QR dengan token khusus perangkat itu, lalu fitur panel muncul di HP.
4. Berikutnya HP tersambung otomatis tanpa memindai ulang, selama aksesnya belum dicabut.

**Fitur di HP:**

| Fitur | Di HP |
|---|---|
| Sesi AI, kuota, CI, agenda, jadwal salat | Isinya sama seperti di panel |
| Kartu izin, timer fokus, menghentikan adzan | Bisa dijawab dan dikendalikan |
| Kontrol musik dan data komputer (CPU, RAM, disk, network, baterai) | Dikirim panel di komputer ke bridge, hanya saat akses HP menyala |
| Pil mengambang dan panel | Diganti **Kamar Tawar**: jam membuka salat, agenda, dan fokus; toples membuka kuota; komputer membuka CI, data komputer, dan tombol Putuskan. Lembar di bawahnya menampilkan sesi AI atau benda yang disentuh. Permintaan izin dan adzan yang mulai diputar muncul sendiri. Warna dinding, langit, matahari, dan bulan bergeser mengikuti jam dan jadwal salat. Saat tidak ada yang bekerja, Tawar bergantian ngeteh, main benang, membaca, dan rebahan |
| Notifikasi (Android) | Muncul saat AI minta izin atau bertanya dan saat CI lulus atau gagal, juga saat aplikasi ditutup atau HP terkunci. Mengetuknya membuka aplikasi. Bisa dimatikan di benda komputer |
| Pengaturan | Hanya notifikasi. Yang lain diubah di komputer |

**Keamanan (wajib):**
- Bridge utama tetap hanya di `127.0.0.1`. HP memakai listener terpisah (port 47822) yang mati secara default dan baru aktif setelah pengguna menyalakannya.
- Koneksi selalu terenkripsi (TLS). HP hanya menerima sertifikat yang sidik jarinya cocok dengan yang ada di QR.
- QR berisi alamat lokal, port, sidik jari sertifikat, dan kode sekali pakai yang cepat kedaluwarsa. Token utama bridge tidak pernah dikirim ke HP.
- Tiap HP punya token sendiri. HP yang tersambung terlihat di desktop dan aksesnya bisa dicabut kapan saja. Desktop hanya menyimpan hash tokennya.
- Aturan izin di 5.2 tetap berlaku: tidak ada persetujuan otomatis, dan keputusan dari HP dicatat di log beserta nama perangkatnya.

**Notifikasi di latar belakang (Android):**
- Layanan latar depan (*foreground service*) di proses sendiri menunggu kabar dari bridge lewat WiFi yang sama. Bridge menahan jawabannya sampai ada kabar, paling lama 2 menit, supaya HP bisa tidur di antaranya. Tanpa server dan tanpa Firebase.
- Notifikasi menyebut agent, tool, dan project, tetapi tidak pernah isi perintahnya, dan tidak punya tombol Izinkan. Jawaban diberikan di aplikasi, tempat isi perintah terlihat utuh.
- HP yang hanya mendengarkan tidak menahan permintaan. Kalau tidak ada panel yang terbuka di komputer atau HP, permintaan langsung ke terminal, dan HP diberi tahu untuk menjawab di sana.
- Notifikasi permintaan hilang sendiri setelah dijawab di mana pun.

**Teknologi:** Tauri v2 dengan plugin barcode scanner, memakai ulang seluruh tampilan widget.

**Tahapan:**
1. Android: sambungkan lewat QR dan tampilan baca saja.
2. Tombol Izinkan dan Tolak, serta aksi lain yang sudah ada di bridge.
3. Kontrol musik dan data komputer.
4. iPhone: fitur yang sama selama aplikasi terbuka, tanpa notifikasi latar belakang. Pengguna membangun dan memasangnya sendiri dengan akun Apple gratis (langkahnya di README). Distribusi lewat TestFlight atau App Store butuh akun Apple Developer berbayar.

**Bukan tujuan:**
- Notifikasi saat HP di luar WiFi yang sama. Itu butuh server.
- Akses dari luar WiFi yang sama.

**Batasan:**
- Komputer harus menyala dan tidak sleep.
- WiFi yang memblokir koneksi antarperangkat (sering di kantor atau kafe) tidak bisa dipakai. Aplikasi menampilkan pesan yang jelas saat komputer tidak ditemukan.
- IP komputer bisa berubah. Kalau komputer tidak menjawab di alamat lama, HP mencarinya di jaringan /24 yang sama dan hanya menerima sertifikat yang cocok. Di jaringan yang lebih besar, HP mungkin perlu memindai ulang.
- Beberapa merek HP (misalnya Xiaomi, Oppo, dan Vivo) mematikan layanan latar belakang. Pengguna perlu mengizinkan mulai otomatis dan baterai tanpa batasan.
- Kalau IP komputer berubah, notifikasi berhenti sampai aplikasi dibuka sekali; aplikasi yang mencari alamat barunya.
- iPhone menghentikan aplikasi di latar belakang. Notifikasi saat aplikasi ditutup butuh server push Apple atau izin khusus dari Apple, jadi tidak dibuat.
- iPhone meminta izin Jaringan Lokal saat pertama menyambung. Kalau ditolak, aplikasi menunjukkan tempat menyalakannya.
- Android 17 mewajibkan izin jaringan lokal untuk aplikasi dengan target SDK 37. Aplikasi ini memakai target 36, jadi izin itu perlu ditambahkan saat targetnya dinaikkan.

## 11. Risiko

| Risiko | Dampak | Mitigasi |
|---|---|---|
| Panel menyetujui perintah berbahaya | Kerusakan file atau data | Isi perintah ditampilkan utuh, tanpa auto-approve, aturan deny tetap berlaku, token + tolak `Origin`, log keputusan |
| Saat hook menunggu panel, prompt terminal tidak muncul | Pengguna di terminal tidak bisa menjawab, dan agent menunggu terus | Tombol **Jawab di terminal**, notifikasi berulang, dan kembali ke terminal otomatis kalau panel atau bridge tidak aktif (5.2). Diuji di tahap 0 |
| Agent punya batas waktu hook sendiri (misalnya Claude Code memakai field `timeout` per hook) | "Tanpa batas waktu" terpotong oleh agent | Installer memasang `timeout` sebesar mungkin untuk hook izin. Nilai maksimal tiap agent dipastikan di tahap 0 |
| Gemini atau Codex tidak mendukung approval lewat hook | Fitur izin hanya untuk Claude Code | Untuk agent itu cukup tampilkan status dan "Jawab di terminal" |
| Format hooks berubah di versi agent baru | Integrasi rusak | Hook gagal dengan aman (agent tetap jalan normal), versi agent yang diuji dicatat di README |
| CPU dari `ps` hanya snapshot | Angka sedikit lebih kasar dari Activity Monitor | Terima untuk v1. Ganti ke `top -l 2` kalau terasa tidak akurat |
| AppleScript tiap detik cukup berat | Overhead naik | Cache hasil musik di `$TMPDIR`, perbarui tiap 5 detik |
| macOS 15.4+ membatasi akses "Now Playing" umum | Hanya Music, Spotify, dan YouTube di browser yang didukung yang terbaca | Dicatat sebagai batasan |
| Übersicht jarang di-update | Bisa rusak di macOS baru | Uji di macOS 26. Cadangannya app SwiftUI kecil |
| Varian notch tidak terlihat menyambung (menu bar tidak transparan, atau Übersicht tidak tergambar di belakang menu bar) | Pil tampak terpisah atau terpotong | Mati secara default. Panel memakai posisi biasa di bawah menu bar |
| Widget Übersicht berada di lapisan desktop, jadi tertutup oleh jendela app mana pun | Permintaan izin bisa terlewat saat pengguna bekerja di app lain | Jendela melayang menampilkan panel di atas semua jendela, dan notifikasi macOS dikirim saat ada permintaan izin |

## 12. Pertanyaan terbuka

1. ~~Wujud maskot~~ → diputuskan: **kucing roti** (lihat 5.4).
2. ~~Posisi panel~~ → diputuskan: **tengah atas** (lihat 5.5).
3. ~~Status Claude Code v1 atau v2~~ → diputuskan: **v1**, bersama Gemini CLI dan Codex CLI.
4. ~~Batas waktu menunggu jawaban~~ → diputuskan: **tanpa batas waktu**, dengan pengaman di 5.2.
5. ~~Pindah ke app Swift supaya pil menyatu dengan notch~~ → diputuskan: **tetap Übersicht** untuk isi panel, ditambah jendela melayang kecil dari Swift supaya panel tidak tertutup jendela lain. Pil berada di bawah notch.
6. ~~Koneksi dan notifikasi aplikasi mobile~~ → diputuskan: **WiFi lokal tanpa server**. Notifikasi tetap muncul saat HP terkunci, selama di WiFi yang sama (diubah 23 Desember 2026, lihat 10.1).

## 13. Referensi

- Hooks Claude Code: https://code.claude.com/docs/en/hooks
- Hooks Gemini CLI: https://geminicli.com/docs/hooks/reference/
- Hooks Codex CLI: https://developers.openai.com/codex/hooks
- PhoneBox: https://github.com/ersinkoc/phonebox
- Coucou: https://github.com/louis-cfm/coucou
