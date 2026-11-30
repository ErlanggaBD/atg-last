# Cara memasang ATG-6.1 di Windows

## 0. Kasus terkonfirmasi: "Windows protected your PC" (Windows 11 64-bit)

Pesan ini **bukan** kegagalan installer. Installer ATG belum ditandatangani secara
digital (unsigned), sehingga Microsoft Defender SmartScreen memblokirnya lebih dulu.
Pemasangan tetap bisa dilanjutkan:

**Cara paling bersih (hilangkan penandaan "dari internet"):**

1. Klik kanan `ATG-6.1-Setup-Windows.exe` → **Properties**.
2. Di tab **General**, bagian bawah, centang **Unblock** / **Hapus blokir**
   (bisa juga lewat tombol **Unblock** di bawah keterangan
   *"This file came from another computer..."*).
3. Klik **OK**, lalu jalankan installer lagi. Biasanya peringatan tidak muncul lagi.

**Kalau peringatan tetap muncul (atau tidak ada tombol Unblock):**

1. Di jendela *"Windows protected your PC"*, klik teks **More info** /
   **Informasi selengkapnya** (bukan tombol *Don't run* / *Jangan jalankan*).
2. Setelah daftar aplikasi terbuka, klik tombol **Run anyway** / **Tetap jalankan**.
3. Installer berjalan normal dan memasang aplikasi untuk pengguna saat ini.

**Lewat PowerShell (kalau cara klik tidak berhasil):** buka PowerShell, lalu:

```powershell
Unblock-File -LiteralPath "C:\Users\<nama-anda>\Downloads\ATG-6.1-Setup-Windows.exe"
```

Setelah itu jalankan installer seperti biasa.

Karena Windows 11-nya 64-bit, pakai **`ATG-6.1-Setup-Windows.exe`**. Berkas 32-bit
hanya cadangan dan tidak perlu dipakai.

Agar peringatan ini hilang permanen untuk semua komputer operator, installer harus
ditandatangani dengan sertifikat *Code Signing* (OV/EV). Tanpa itu, Windows akan
selalu menandainya sebagai *Unknown publisher*.

## 1. Pilih berkas yang benar

| Berkas | Untuk apa | Ukuran |
|---|---|---|
| `ATG-6.1-Setup-Windows.exe` | Installer utama, Windows **64-bit** | 100 MB |
| `ATG-6.1-Setup-Windows-32bit.exe` | Installer cadangan, Windows **32-bit maupun 64-bit** | 95 MB |
| `ATG-6.1-Windows-Portable-x64.zip` | Tanpa instalasi: ekstrak lalu jalankan `ATG-6.0.exe` | 145 MB |
| `ATG-6.1-desktop.exe` | **Bukan installer.** Ini aplikasi mentah; kalau dijalankan ia hanya membuka aplikasi, tidak memasang apa pun. | 193 MB |

Kalau tidak tahu Windows 32-bit atau 64-bit: tekan `Win + R`, ketik `msinfo32`, lihat
baris **System Type**.
- `x64-based PC` → 64-bit
- `x86-based PC` → 32-bit

Persyaratan aplikasi: **Windows 10 atau lebih baru**. Windows 7/8/8.1 tidak didukung
oleh Electron 36 (aplikasi akan terpasang tetapi tidak bisa dibuka).

## 2. Sebelum menjalankan installer

1. Pastikan berkas benar-benar tersalin utuh. Bandingkan SHA-256 (lihat bagian 4).
2. Klik kanan berkas → **Properties** → centang **Unblock** → **OK**
   (muncul kalau berkas diunduh dari internet atau dikirim lewat chat).
3. Klik kanan → **Run as administrator**.

## 3. Arti pesan error dan tindakannya

| Pesan yang muncul | Artinya | Tindakan |
|---|---|---|
| "Windows protected your PC" / "Windows melindungi PC Anda" | SmartScreen, karena installer belum ditandatangani (unsigned) | Ikuti bagian 0 di atas |
| "This app can't run on your PC" / "bukan aplikasi Win32 yang valid" | Berkas terpotong/rusak saat transfer | Unduh/kirim ulang, lalu cek SHA-256 |
| "64-bit Windows is required" | Windows-nya 32-bit | Pakai `ATG-6.1-Setup-Windows-32bit.exe` |
| Antivirus menghapus/mengarantina berkas | Installer unsigned dianggap mencurigakan | Tambahkan pengecualian (exclusion) di antivirus, lalu jalankan lagi |
| "There is not enough space on the disk" | Ruang disk kurang | Sediakan minimal ±600 MB kosong di drive C: |
| "ATG-6.0 is running. Please close it" | Aplikasi masih terbuka | Tutup aplikasi (Terminal/Task Manager), lalu **Retry** |
| Tidak terjadi apa-apa saat diklik dua kali | Diblokir kebijakan (AppLocker/policy) atau SmartScreen menutup tanpa pesan | Jalankan lewat Command Prompt sebagai admin, atau pakai versi portable (ZIP) |
| Terpasang, tetapi aplikasi tidak terbuka | Windows 7/8, atau diblokir antivirus | Cek versi Windows; lihat Event Viewer |

## 4. Memeriksa keutuhan berkas

Di Windows, buka Command Prompt lalu jalankan:

```
certutil -hashfile "ATG-6.1-Setup-Windows.exe" SHA256
```

Bandingkan dengan nilai berikut (huruf besar/kecil tidak berpengaruh):

| Berkas | SHA-256 |
|---|---|
| `ATG-6.1-Setup-Windows.exe` | `b311bd3416a7ac9c546eb772208a30b4a35c425e5e4ea4a857c9d56699a2813c` |
| `ATG-6.1-Setup-Windows-32bit.exe` | `53d39fee2d9265ae5792049d7a3dd1597e48d3cdc2cc82333cd2f4aa66d0ba42` |
| `ATG-6.1-Windows-Portable-x64.zip` | `0ffc0e06d99a8555d14858887255d28831d9cb220350a7850c060da99684e422` |

Kalau hasilnya berbeda, berkas rusak saat transfer — jangan dipakai.

## 5. Setelah terpasang

Installer memasang aplikasi di `%LOCALAPPDATA%\Programs\ATG-6.0` (per pengguna,
tidak perlu hak admin) dan membuat shortcut **ATG-6.0** di Desktop serta Start Menu.
