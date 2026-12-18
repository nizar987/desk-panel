# Desk panel (MVP)

Panel di tengah atas desktop Mac, berisi jam, Tawar si kucing roti, sesi Claude Code, kartu izin, dan data Mac. Dibuat sebagai widget [Übersicht](https://tracesof.net/uebersicht/). Rancangannya ada di [PRD.md](PRD.md), contoh tampilannya di [preview/index.html](preview/index.html).

Mencakup tahap 1 sampai 4 dari PRD: panel dasar, Claude Code, Codex CLI, dan Gemini CLI. Izin bisa dijawab dari panel untuk Claude Code dan Codex. Gemini CLI hanya dipantau, karena hooks-nya tidak bisa menjawab prompt izin; izinnya tetap dijawab di terminal.

## Pasang

1. Pasang Übersicht dan Node.js. Jendela melayang juga butuh compiler Swift (`xcode-select --install`).

   ```bash
   brew install --cask ubersicht
   ```

   ```bash
   brew install node
   ```

2. Buka Übersicht sekali supaya folder widget-nya dibuat.
3. Jalankan installer dari folder ini:

   ```bash
   ./install.sh
   ```

   Installer menampilkan perubahan ke `~/.claude/settings.json`, `~/.codex/hooks.json`, dan `~/.gemini/settings.json` (dua terakhir hanya kalau foldernya ada) dan baru menulis masing-masing setelah kamu ketik `y`. Hooks lain yang sudah ada tidak diubah, dan backup disimpan di `~/.desk-panel/backup/`.
4. Buka sesi agent baru. Kalau agent meminta review hooks yang berubah, setujui lewat `/hooks` (Codex selalu memintanya untuk hooks baru).
5. Supaya tombol dan hover bisa dipakai, aktifkan interaksi widget di menu Übersicht.

## Pengaturan

Ubah konstanta di bagian atas `widget/desk-panel.widget/index.jsx` (atau salinannya di folder widget Übersicht):

| Konstanta | Isi |
|---|---|
| `MODE` | `'minimal'` (default): pil kecil yang membesar jadi panel penuh saat kursor di atasnya. `'penuh'`: selalu panel penuh |
| `NOTCH` | `true` untuk panel hitam yang menggantung dari notch, di atas menu bar. Jendela melayang mengikutinya otomatis. Atur `MENUBAR` ke tinggi menu bar layarmu |
| `FLOAT` | `true` (default): panel digambar oleh jendela melayang dan selalu di atas jendela lain, bisa digeser (tekan lalu geser, posisinya diingat) dan dikembalikan ke tengah dengan double-klik. Kalau ditaruh di separuh bawah layar, panel otomatis membuka ke atas. `false`: panel di desktop, tertutup jendela |
| `TOP` | Jarak dari bawah menu bar dalam px |

### Bahasa, jadwal salat, dan adzan

Bahasa (Indonesia atau English) dan adzan (nyala atau mati) dipilih di bagian **Pengaturan** di bawah panel. Pilihannya disimpan di `~/.desk-panel/settings.json`.

Lokasi untuk jadwal salat dicari otomatis. Jendela melayang (`DeskPanelFloat.app`) meminta lokasi Mac ke Location Services dengan ketelitian sekitar 1 km. Lokasi dicek saat start, tiap 30 menit, dan 20 detik setelah Mac bangun dari sleep, jadi jadwalnya ikut berpindah antara rumah dan kantor.

- Saat pertama jalan, macOS bertanya apakah DeskPanelFloat boleh memakai lokasi. Kalau ditolak, jadwal memakai tempat terakhir (awalnya Jakarta), dan panel menampilkan petunjuk cara mengizinkannya.
- Koordinat dibulatkan ke sekitar 1 km dan hanya dikirim ke bridge di 127.0.0.1. Nama kotanya dicari lewat geocoder Apple.
- Kalau ingin lokasi tetap, isi sendiri dan matikan pencarian otomatis:

  ```json
  { "lang": "id", "city": "Bandung", "lat": -6.9175, "lon": 107.6191, "autoLocation": false, "adzan": true }
  ```

  Bridge membaca ulang file ini begitu berubah, jadi tidak perlu restart.
- Jadwal dihitung di Mac tanpa internet dengan parameter Kemenag RI: Subuh 20°, Isya 18°, Asar mazhab Syafi'i, dan ihtiyat 2 menit. Untuk Jakarta, hasilnya sama persis dengan tabel Kemenag atau paling meleset 1 menit (lihat `tests/prayer.test.mjs`). Zona waktu mengikuti jam Mac.
- Saat masuk waktu salat, bridge mengirim notifikasi dan memutar `~/.desk-panel/adzan.mp3`. Kalau ada `adzan-subuh.mp3`, file itu dipakai untuk Subuh. File adzan tidak disertakan, jadi siapkan sendiri. File yang ditaruh di folder proyek ini ikut disalin ke `~/.desk-panel` saat `install.sh` dijalankan. Selama belum ada file, notifikasinya hanya berbunyi biasa.
- Selama adzan diputar, panel tetap terbuka penuh dan ada tombol **Hentikan**. **Coba suara** di Pengaturan memutar adzan untuk mengecek file dan volumenya, dan **Coba subuh** muncul kalau ada `adzan-subuh.mp3`.
- Adzan hanya diputar kalau Mac menyala tepat di menit masuk waktu. Mac yang baru bangun setelah itu tidak memutarnya.

## Cara kerja

```
Claude Code ── hook ──▶ ~/.desk-panel/desk-hook ──▶ bridge (127.0.0.1:47821) ◀── panel.sh ◀── widget
```

- `floater/DeskPanelFloat.swift` adalah aplikasi kecil tanpa ikon Dock. Ia memuat halaman widget dari server lokal Übersicht (`127.0.0.1:41416`) ke jendela transparan di tengah atas yang selalu di atas jendela lain. Klik di luar panel tembus ke aplikasi di bawahnya. Butuh Übersicht tetap jalan.
- `bridge/server.js` jalan sebagai LaunchAgent. Ia mencatat sesi dan menahan permintaan izin sampai kamu menjawab di panel.
- Hanya tombol **Izinkan** yang bisa menyetujui. Kalau panel tidak aktif lebih dari 10 detik, bridge mati, kamu menekan **Jawab di terminal**, atau kamu membatalkan di terminal, permintaan dikembalikan ke prompt terminal, tidak pernah disetujui otomatis.
- Pertanyaan pilihan ganda dari Claude Code (`AskUserQuestion`) bisa dijawab di panel: pilih opsinya, lalu **Kirim jawaban**. Untuk jawaban di luar pilihan, tekan **Jawaban lain? Jawab di terminal**. Persetujuan rencana (`ExitPlanMode`) tetap dijawab di terminal.
- **Sisa kuota** tampil di tab Ringkasan. Kalau ada kuota yang terpakai 80% atau lebih, pil ikut memberi peringatan, dan di atas 90% Tawar pusing. Kuota Claude dibaca tiap 5 menit dari server Anthropic (`api.anthropic.com/api/oauth/usage`) memakai token login Claude Code di Keychain (`Claude Code-credentials`), jadi jalan juga di aplikasi desktop. Token tidak disimpan atau dicatat, hanya boleh dikirim ke api.anthropic.com, dan tidak pernah diperbarui oleh bridge (token kedaluwarsa ditunggu sampai Claude Code memperbaruinya). Alamat ini tidak didokumentasikan Anthropic, jadi kalau berubah, kuota Claude hanya hilang dari panel. Sumber kedua adalah status line Claude Code: installer memasang `desk-hook StatusLine claude` sebagai `statusLine` (tidak mencetak apa-apa), tapi hanya kalau kamu belum punya status line sendiri. Kalau sudah punya, teruskan input-nya dari skrip kamu: `input=$(cat); printf '%s' "$input" | ~/.desk-panel/desk-hook StatusLine claude`. Data ini hanya ada untuk paket Pro, Max, dan Ultra, setelah balasan pertama di sesi CLI. Kuota Codex dibaca dari file sesinya di `~/.codex/sessions`. Gemini CLI tidak menyimpan data kuota, jadi tidak ditampilkan.
- Setiap keputusan dicatat di `~/.desk-panel/decisions.log`.
- Bridge hanya menerima request dari 127.0.0.1 yang membawa token dari `~/.desk-panel/token`, dan menolak semua request yang punya header `Origin` (dari browser).

## Tes

```bash
node --test tests/*.test.mjs
```

Tes bridge membuka port lokal sementara dan folder sementara, tanpa menyentuh `~/.desk-panel` atau config Claude.

## Copot

```bash
./uninstall.sh
```

Menghapus LaunchAgent, hooks desk panel di config Claude, Codex, dan Gemini (hooks lain tetap), dan widget. Folder `~/.desk-panel` dibiarkan.

## Yang belum diuji di Mac asli

- Widget di dalam Übersicht. Kodenya sudah dirender dengan React di browser, tapi belum di Übersicht sendiri.
- Hooks di Claude Code sungguhan. Format keputusan `PermissionRequest` mengikuti dokumentasi, dan perlu dicek apakah prompt terminal tertahan selama panel menunggu (PRD tahap 0).
- Varian notch (`NOTCH = true`) di layar asli.
- Hooks Codex dan Gemini di CLI sungguhan. Format `PermissionRequest` Codex mengikuti dokumentasi resminya.
- Klik pertama pada tombol di jendela melayang. Kalau klik pertama hanya memfokuskan jendela, perlu diperbaiki.
