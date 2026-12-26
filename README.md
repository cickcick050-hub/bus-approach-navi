# バス接近ナビ（野方駅・野方駅入口・東名大和）

野方駅（北口・南口）・野方駅入口・東名大和を通るバスの接近情報を、スマートフォンでパッと確認できるWebアプリです。

## 対応バス停・データソース

| バス停 | 事業者・系統 | データ取得方式 |
|---|---|---|
| **野方駅北口 / 野方駅（南口）** | 都営バス（王78） | ODPT公開API（トークン不要・LIVE実データ） |
| **野方駅北口 / 南口 / 野方駅入口** | 関東バス・国際興業バス（赤31・宿05・中01・中03・高10・高60 等） | 設定画面からODPT無料トークン入力でLIVE実データ（未入力時はデモ表示） |
| **東名大和** | 小田急ハイウェイバス（箱根線：上り・下り） | ローカルサーバー（`start-server.ps1`）または Cloudflare Workers 中継URL設定でLIVE実データ（未設定時は目安ダイヤ＋公式バスロケ直リンク） |
| **東名大和** | JR東名ハイウェイバス・羽田空港連絡バス | 代表発車目安カウントダウン＋マイ便登録＋公式運行情報リンク |

## GitHub Pages で公開してスマホで使う手順

1. GitHub で新しいパブリックリポジトリを作成（例：`bus-approach-navi`）。
2. このフォルダ内のファイル・フォルダ（`index.html`, `styles.css`, `manifest.json`, `icon.svg`, `js/`, `cloudflare-worker/` 等）をそのままアップロード。
3. リポジトリの **Settings** → **Pages** を開き、**Branch** を `main` / `/ (root)` にして **Save**。
4. 1〜2分後に表示される `https://<ユーザー名>.github.io/<リポジトリ名>/` をスマホで開きます。
5. スマホのブラウザメニューから **「ホーム画面に追加」** を選ぶと、アプリのように1タップで起動できます。

## （任意）スマホでも小田急高速バスをLIVE表示する手順（無料）

GitHub Pages は静的サイトのため、`start-server.ps1` の代わりに無料の **Cloudflare Workers** を中継サーバーとして使えます。

1. [Cloudflare](https://dash.cloudflare.com/) に無料登録 → **Workers & Pages** → **Create Worker**。
2. 同梱の `cloudflare-worker/odakyu-proxy.js` の中身をそのまま貼り付けて **Deploy**。
3. 発行されたURL（例：`https://odakyu-proxy.xxxx.workers.dev`）をコピー。
4. バス接近ナビの右上 **歯車アイコン（設定）** → **「小田急高速バス 中継API URL」** に貼り付けて **「接続テスト」→「URLを保存」**。

## ローカル（Windows PC）での起動

```powershell
powershell -ExecutionPolicy Bypass -File .\start-server.ps1 -Port 8080
```
起動後、ブラウザで `http://localhost:8080/` を開きます。
