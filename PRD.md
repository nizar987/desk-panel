# PRD: desk panel live untuk Mac (widget Übersicht)

Status: draf v0.2 · 18 Desember 2026

## 1. Ringkasan

Widget desktop yang menempel di wallpaper Mac. Panel ini menampilkan dua hal secara live:

1. **Sesi AI coding yang sedang berjalan**, yaitu Claude Code, Gemini CLI, dan Codex CLI. Kalau AI meminta izin (misalnya ingin menjalankan perintah atau mengubah file), pengguna bisa langsung menekan **Izinkan** atau **Tolak** dari panel.
2. **Kondisi Mac**: CPU, RAM, disk, network, baterai, dan lagu yang diputar, di-update tiap detik.

Panel ini ditemani maskot kucing roti bernama **Tawar** yang bereaksi terhadap kondisi Mac dan sesi AI.

Inspirasi: [PhoneBox](https://github.com/ersinkoc/phonebox) untuk panel datanya, dan [Coucou](https://github.com/louis-cfm/coucou) untuk maskot yang terasa hidup serta approval sesi AI. Dibangun di atas [Übersicht](https://tracesof.net/uebersicht/).

## 2. Masalah dan tujuan

**Masalah:**
- AI coding agent sering berhenti karena menunggu izin, sementara pengguna sedang berada di jendela lain. Waktu terbuang sampai pengguna sadar dan kembali ke terminal.
- Kalau ada beberapa sesi di beberapa terminal, sulit melihat mana yang sedang bekerja, mana yang menunggu, dan mana yang sudah selesai.
- Untuk melihat CPU, RAM, atau lagu, pengguna harus membuka Activity Monitor atau menu bar.

**Tujuan:**
- Semua sesi AI yang aktif terlihat sekilas di desktop, lengkap dengan statusnya.
- Permintaan izin dari AI bisa dijawab dari panel tanpa pindah ke terminal, dengan aman.
- Kondisi Mac terlihat live tiap detik.
- Tampilannya menyenangkan dan punya karakter, serta ringan.

**Bukan tujuan v1:**
- Widget resmi macOS (WidgetKit) atau Notification Center.
- Panel di HP, iPad, atau browser.
- Chat dengan AI atau mengetik prompt dari panel.
- Menjawab pertanyaan pilihan ganda atau teks bebas dari AI (lihat 5.6).
- ChatGPT app atau Gemini web. Yang didukung hanya agent CLI di terminal.
- Akun, cloud, atau sinkronisasi.

## 3. Pengguna

Developer yang bekerja lama di depan Mac dan menjalankan satu atau lebih AI coding agent (Claude Code, Gemini CLI, Codex CLI) sekaligus sambil mengerjakan hal lain.

## 4. Arsitektur

### 4.1 Komponen

| Komponen | Tugas | Teknologi |
|---|---|---|
| Widget | Tampilan panel, maskot, tombol Izinkan/Tolak | Übersicht, JSX + CSS |
| `panel.sh` | Ambil data Mac dan state sesi AI, cetak satu baris JSON tiap detik | `bash` + perintah bawaan macOS + `curl` |
| Bridge | Server lokal kecil yang mencatat sesi AI dan menahan permintaan izin sampai dijawab | Node.js tanpa dependensi npm, jalan sebagai LaunchAgent |
| `desk-hook` | Script yang dipanggil oleh hooks Claude Code, Gemini CLI, dan Codex CLI, lalu meneruskan event ke bridge | `bash` + `curl` (start lebih cepat dari Node) |
| Jendela melayang | Menampilkan widget yang sama di atas semua jendela, karena Übersicht hanya bisa menggambar di lapisan desktop | Swift (AppKit + WKWebView), memuat server lokal Übersicht |
| Installer | Memasang hooks ke config masing-masing agent, dengan backup dan uninstall | `bash` |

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
| Gemini CLI | `SessionStart`, `BeforeAgent`, `BeforeTool`, `Notification`, `AfterAgent`, `SessionEnd` | Tidak ada. Dokumentasi menyebut hook `Notification` (`ToolPermission`) hanya untuk observasi | Hanya status; panel menampilkan "minta izin di terminal" |
| Codex CLI | `SessionStart`, `UserPromptSubmit`, `PreToolUse`, `PermissionRequest`, `Stop`, `SessionEnd` di `~/.codex/hooks.json` | `PermissionRequest`, format sama dengan Claude Code (`hookSpecificOutput.decision.behavior`) | Hooks baru harus di-*trust* pengguna lewat `/hooks` di Codex. `timeout` dalam detik |

Lokasi config yang diubah installer: `~/.claude/settings.json`, `~/.gemini/settings.json`, `~/.codex/hooks.json`.

### 4.4 Struktur folder

```
desk-panel/
  widget/desk-panel.widget/
    index.jsx       # tampilan, state, daftar sesi, kartu izin
    lib/mascot.jsx  # SVG Tawar + ekspresinya
    lib/logic.js    # aturan ekspresi, urutan sesi, format angka
    panel.sh        # data Mac + state bridge → JSON
    decide.sh       # kirim jawaban tombol ke bridge
  bridge/
    server.js       # bridge lokal
    desk-hook       # dipanggil oleh hooks agent (bash + curl)
    agent-config.js  # tambah/hapus hooks di config Claude, Codex, dan Gemini
  tests/            # node --test
  install.sh        # pasang bridge, LaunchAgent, hooks (dengan backup)
  uninstall.sh      # kembalikan semua config ke kondisi semula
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

### 5.2 Konfirmasi izin dari panel

Saat ada permintaan izin, panel menampilkan kartu:

- Nama agent dan proyek.
- Apa yang diminta: nama tool dan isinya secara lengkap, misalnya perintah shell utuh atau path file yang akan diubah. Teks panjang dipotong dengan tombol "Lihat semua".
- Dua tombol utama: **Izinkan** dan **Tolak**, plus tautan kecil **Jawab di terminal** untuk mengembalikan permintaan ke prompt terminal.
- Lama menunggu ditampilkan, misalnya "Menunggu 4m 10d".
- Notifikasi macOS dengan suara pendek dikirim saat permintaan masuk, karena panel bisa tertutup jendela app (lihat risiko di bagian 11). Kalau belum dijawab, notifikasi diulang tiap 5 menit.
- Kalau ada beberapa permintaan sekaligus, ditampilkan satu per satu dengan penanda "1 dari 3".

**Tidak ada batas waktu.** Permintaan izin menunggu di panel sampai pengguna menjawab. Agar agent tidak macet selamanya, permintaan **dikembalikan ke terminal** (bukan diizinkan) hanya dalam kondisi berikut:
- Bridge tidak bisa dihubungi atau koneksinya terputus (misalnya bridge crash atau restart).
- Panel tidak aktif: bridge tidak menerima request dari `panel.sh` selama lebih dari 10 detik, misalnya karena Übersicht ditutup atau Mac sedang sleep.
- Pengguna menekan **Jawab di terminal**.
- Pengguna membatalkan dari terminal (misalnya `Esc` atau `Ctrl+C` di agent). Perilaku ini perlu dipastikan di tahap 0.

Aturan keamanan (wajib):
- **Tidak ada persetujuan otomatis.** Dalam kondisi apa pun selain tombol **Izinkan**, keputusan dikembalikan ke terminal, bukan diizinkan.
- Tidak ada tombol "Izinkan semua" atau "Selalu izinkan" di v1.
- Aturan *deny* di config agent tetap berlaku dan tidak bisa dilewati dari panel.
- Setiap keputusan dicatat di `~/.desk-panel/decisions.log` (waktu, agent, proyek, isi permintaan, keputusan).

### 5.3 Data Mac

| Data | Sumber | Catatan |
|---|---|---|
| Jam dan tanggal | JavaScript `Date` | Format 24 jam, bahasa Indonesia |
| CPU % | `ps -A -o %cpu` dibagi jumlah core | Perkiraan cepat, bukan rata-rata sampel |
| RAM terpakai / total | `vm_stat` + `sysctl hw.memsize` | Active + wired + compressed |
| Disk terpakai / total | `df -k /` | Volume utama |
| Network naik/turun | `netstat -ibn` pada interface default | Kecepatan dihitung dari selisih per detik |
| Baterai % dan status charging | `pmset -g batt` | Disembunyikan di Mac tanpa baterai |
| Lagu yang diputar | AppleScript ke Music dan Spotify | Hanya dicek kalau app-nya sedang berjalan |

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
| Ada sesi AI yang sedang bekerja | Fokus: memakai kacamata kecil dan mengetik di laptop mini |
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
- Urutan dari atas: jam dan Tawar, kartu izin (kalau ada), daftar sesi AI, lalu data Mac.
- Posisi default di **tengah atas** desktop, tepat di bawah menu bar (dan di bawah notch pada MacBook ber-notch). Posisinya bisa diubah lewat satu konstanta.
- Karena area tengah atas sering tertutup jendela app, panel dibuat ringkas: lebar sekitar 340 px dan tinggi maksimal sekitar 40% layar. Kalau isinya lebih panjang, daftar sesi AI bisa di-scroll.
- **Mode minimal** (bisa dipilih lewat satu konstanta: `penuh` atau `minimal`):
  - Panel mengecil menjadi pil satu baris di bawah notch, berisi Tawar kecil (sekitar 40 px, ekspresinya tetap berubah), jam, ringkasan sesi AI, dan CPU.
  - Ringkasan sesi AI menampilkan satu hal terpenting saja, berurutan: "Bridge mati", "N butuh izin", "N bekerja", "N menunggu kamu", atau "Semua aman". Baterai di bawah 20% dan judul lagu ikut tampil kalau ada.
  - Pil membesar menjadi panel penuh saat kursor diarahkan ke panel, dan mengecil lagi 1,5 detik setelah kursor keluar.
  - Selama ada permintaan izin, panel **selalu tampil penuh** dan baru mengecil setelah semua permintaan dijawab.
  - Contoh tampilannya ada di `preview/index.html` (tombol "Mode minimal").
- **Varian "menyatu dengan notch" (uji coba):** panel berwarna hitam pekat (`#000`) digambar mulai dari tepi atas layar, di belakang menu bar yang transparan (macOS 26), dengan sudut atas lurus dan sudut bawah membulat. Hasilnya terlihat seperti notch yang memanjang ke bawah, baik saat berupa pil maupun panel penuh.
  - Isi panel dimulai di bawah tinggi menu bar, supaya tidak tertutup notch.
  - Bagian panel yang berada di area menu bar tidak bisa di-hover atau diklik, karena ditangkap menu bar. Hover dan klik hanya bekerja di bagian bawahnya.
  - Item menu bar yang dekat ke tengah layar akan tergambar di atas panel. Lebar panel dijaga sekitar 340 px supaya tidak mengenai item menu bar.
  - Hanya dipakai kalau uji coba tahap 0 berhasil. Kalau gagal, panel kembali ke posisi di bawah menu bar.
  - Contoh tampilannya ada di `preview/index.html` (tombol "Menyatu dengan notch").
- Angka memakai `font-variant-numeric: tabular-nums` supaya tidak goyang saat berubah.
- Bar tipis untuk CPU, RAM, dan disk. Warnanya netral, berubah kuning di atas 70% dan merah di atas 90%.
- Tombol Izinkan dan Tolak minimal 32 px tingginya, dengan warna dan label teks yang jelas berbeda (tidak hanya dibedakan warna).
- Label memakai huruf kapital hanya di awal kalimat, contoh "Sedang diputar".

### 5.6 State khusus

| Kondisi | Yang tampil |
|---|---|
| Detik pertama (belum ada data) | Kerangka panel, Tawar santai |
| Script gagal atau output rusak | Pesan singkat "Data tidak terbaca", Tawar bingung |
| Bridge mati | Bagian sesi AI menampilkan "Bridge tidak berjalan". Data Mac tetap tampil |
| AI bertanya pilihan ganda atau teks bebas | Baris sesi berstatus "Menunggu kamu" dengan petunjuk "Jawab di terminal" |
| Permintaan izin dikembalikan ke terminal | Kartu hilang, baris sesi menampilkan "Dijawab di terminal" |
| Tidak ada baterai | Baris baterai disembunyikan |
| Tidak ada lagu | Baris musik disembunyikan |
| Tidak ada koneksi network | Network menampilkan "Offline" |

## 6. Keamanan

Bridge bisa menyetujui perintah yang dijalankan AI di Mac pengguna, jadi bagian ini wajib.

- Bridge hanya mendengarkan di `127.0.0.1`, tidak pernah di jaringan.
- Setiap request ke bridge wajib membawa token acak yang dibuat saat instalasi dan disimpan di `~/.desk-panel/token` (izin file `600`).
- Bridge **menolak semua request yang punya header `Origin`**. Browser selalu mengirim header ini, sehingga website jahat tidak bisa mengirim persetujuan ke bridge lewat browser. Widget dan hooks memakai `curl` atau Node, yang tidak mengirim `Origin`.
- Tidak ada persetujuan otomatis dalam kondisi apa pun (lihat 5.2).
- Installer menampilkan perubahan config sebelum menulis, membuat backup, dan `uninstall.sh` mengembalikan semuanya.

## 7. Kebutuhan non-fungsional

- Data Mac di-refresh tiap 1 detik. `panel.sh` selesai dalam waktu kurang dari 200 ms.
- Overhead panel dan bridge kurang dari 2% CPU secara rata-rata.
- Hook event status menambah jeda kurang dari 100 ms ke agent.
- Tidak ada request ke internet. Semua data dibaca dari lokal.
- Tidak butuh hak admin.
- Dependensi: Übersicht dan Node.js (tanpa paket npm).
- Izin macOS yang diminta: **Automation** untuk Music/Spotify, sekali saat pertama jalan. Kalau ditolak, baris musik disembunyikan.

## 8. Kriteria selesai v1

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

| Tahap | Isi | Hasil |
|---|---|---|
| 0. Uji coba | Prototipe kecil untuk memastikan: (a) perilaku hooks tiap agent, yaitu apakah prompt terminal tertahan saat hook menunggu, berapa batas waktu hook, dan format keputusan Gemini dan Codex; (b) apakah widget Übersicht hitam di `top: 0` terlihat di belakang menu bar transparan dan menyambung dengan notch, termasuk saat "Reduce transparency" aktif dan dengan setting tampilan menu bar yang berbeda | Tabel 4.3 terkonfirmasi atau direvisi, dan keputusan memakai varian notch atau tidak |
| 1. Panel dasar | Data Mac + Tawar + tampilan | Widget jalan tanpa fitur AI |
| 2. Claude Code | Bridge, `desk-hook`, installer, daftar sesi, kartu izin | Kriteria 3–8 dan 10 terpenuhi untuk Claude Code |
| 3. Gemini CLI | Hooks Gemini | Status sesi, dan approval kalau tahap 0 membuktikannya bisa |
| 4. Codex CLI | Hooks Codex | Status sesi, dan approval kalau tahap 0 membuktikannya bisa |

## 10. Rencana lanjutan (setelah v1)

- Menjawab pertanyaan pilihan ganda dari AI langsung di panel.
- Tombol untuk membuka terminal tempat sesi berjalan.
- Klik di panel untuk play/pause atau membuka Activity Monitor.
- Sisa kuota Claude, Gemini, dan Codex.
- Pilihan tema terang dan baju musiman untuk Tawar.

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
| macOS 15.4+ membatasi akses "Now Playing" umum | Hanya Music dan Spotify yang terbaca | Dicatat sebagai batasan v1 |
| Übersicht jarang di-update | Bisa rusak di macOS baru | Uji di macOS 26. Cadangannya app SwiftUI kecil |
| Varian notch tidak terlihat menyambung (menu bar tidak transparan, atau Übersicht tidak tergambar di belakang menu bar) | Pil tampak terpisah atau terpotong | Diuji di tahap 0. Kalau gagal, pakai posisi biasa di bawah menu bar |
| Widget Übersicht berada di lapisan desktop, jadi tertutup oleh jendela app mana pun | Permintaan izin bisa terlewat saat pengguna bekerja di app lain | v1: bridge mengirim notifikasi macOS (dengan suara pendek) saat ada permintaan izin, yang mengarahkan pengguna ke panel. v2: overlay kecil di notch yang tampil di atas jendela, seperti Coucou |

## 12. Pertanyaan terbuka

1. ~~Wujud maskot~~ → diputuskan: **kucing roti** (lihat 5.4).
2. ~~Posisi panel~~ → diputuskan: **tengah atas** (lihat 5.5).
3. ~~Status Claude Code v1 atau v2~~ → diputuskan: **v1**, bersama Gemini CLI dan Codex CLI.
4. ~~Batas waktu menunggu jawaban~~ → diputuskan: **tanpa batas waktu**, dengan pengaman di 5.2.
5. ~~Pindah ke app Swift supaya pil menyatu dengan notch~~ → diputuskan: **tetap Übersicht**. Pil berada di bawah notch, dan notifikasi macOS tetap menjadi cara utama memberi tahu permintaan izin saat panel tertutup jendela.

## 13. Referensi

- Hooks Claude Code: https://code.claude.com/docs/en/hooks
- Hooks Gemini CLI: https://geminicli.com/docs/hooks/reference/
- Hooks Codex CLI: https://developers.openai.com/codex/hooks
- PhoneBox: https://github.com/ersinkoc/phonebox
- Coucou: https://github.com/louis-cfm/coucou
