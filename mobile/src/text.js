// The phone app's own words; everything inside the panel comes from the widget's i18n.js.
const ID = {
  title: 'Sambungkan ke komputer',
  steps: ['Buka panel di komputer, lalu tab Pengaturan.', 'Di bagian HP, pilih Nyala lalu Sambungkan HP.', 'Pindai kode QR yang muncul. HP dan komputer harus di WiFi yang sama.'],
  scan: 'Pindai kode QR', aim: 'Arahkan ke kode QR di komputer', cancel: 'Batal', connecting: 'Menyambungkan…',
  e_link: 'Itu bukan kode QR dari Desk panel.',
  e_expired: 'Kode QR sudah tidak berlaku. Tampilkan yang baru di komputer, lalu pindai lagi.',
  e_away: 'Komputer tidak bisa dihubungi. Pastikan HP dan komputer di WiFi yang sama. WiFi kantor atau publik kadang melarang perangkat saling terhubung.',
  e_camera: 'Izinkan kamera untuk Desk panel di pengaturan HP, lalu coba lagi.',
  e_failed: 'Gagal menyambungkan. Coba lagi.',
  e_revoked: 'Akses HP ini sudah dicabut di komputer. Pindai kode QR baru untuk menyambungkan lagi.',
  looking: name => `Mencari ${name}`,
  lookingWhy: 'Pastikan komputer menyala, tidak tidur, dan di WiFi yang sama. Panel muncul lagi sendiri begitu ditemukan.',
  connected: name => `Tersambung ke ${name}`, disconnect: 'Putuskan', sure: 'Yakin, putuskan',
  notSent: 'Belum terkirim. Coba lagi.',
  idle: { tea: 'Ngeteh dulu, lagi kosong', yarn: 'Main benang, belum ada kerjaan', book: 'Baca buku sambil menunggu', nap: 'Rebahan dulu, semua beres' },
};
const EN = {
  title: 'Connect to your computer',
  steps: ['Open the panel on the computer, then its Settings tab.', 'Under Phone, choose On, then Connect a phone.', 'Scan the QR code it shows. The phone and the computer must be on the same WiFi.'],
  scan: 'Scan the QR code', aim: 'Point at the QR code on the computer', cancel: 'Cancel', connecting: 'Connecting…',
  e_link: 'That is not a Desk panel QR code.',
  e_expired: 'The QR code no longer works. Show a new one on the computer and scan again.',
  e_away: 'The computer cannot be reached. Check that both are on the same WiFi. Office and public WiFi sometimes keep devices apart.',
  e_camera: 'Allow the camera for Desk panel in the phone settings, then try again.',
  e_failed: 'Could not connect. Try again.',
  e_revoked: 'This phone was removed on the computer. Scan a new QR code to connect again.',
  looking: name => `Looking for ${name}`,
  lookingWhy: 'Check that the computer is on, awake, and on the same WiFi. The panel comes back by itself once it is found.',
  connected: name => `Connected to ${name}`, disconnect: 'Disconnect', sure: 'Yes, disconnect',
  notSent: 'Not sent. Try again.',
  idle: { tea: 'Tea break, nothing to do', yarn: 'Playing while it is quiet', book: 'Reading until work comes in', nap: 'Lying down, all is done' },
};
export const words = lang => (lang === 'en' ? EN : ID);
