# ლაივზე გაშვება — ნაბიჯები

## 1. 30-წუთიანი განახლება (Cloudflare Worker, უფასო)
1. GitHub → Settings → Developer settings → **Fine-grained tokens** → Generate new token
   - Repository access: **Only select repositories → rate-compare**
   - Permissions → Repository → **Actions: Read and write**
   - ვადა: 1 წელი (კალენდარში ჩაინიშნეთ განახლება)
2. Cloudflare → **Workers & Pages → Create → Worker** → სახელი `rate-compare-cron` → Deploy → **Edit code** → ჩასვით `cloudflare/worker.js` → Deploy
3. Worker → **Settings → Variables and Secrets → Add → Secret**: `GITHUB_TOKEN` = ტოკენი
4. Worker → **Settings → Triggers → Cron Triggers → Add**: `*/30 * * * *`
5. შემოწმება: Worker-ის მისამართის გახსნისას უნდა ეწეროს `last run: … (workflow_dispatch …)`

## 2. დომენი
1. იყიდეთ დომენი (`.ge` — nic.ge-ზე ჩამოთვლილ რეგისტრატორთან, ან `.com`)
2. Cloudflare → **Add a site** → დომენი → Free plan → რეგისტრატორთან NS-ები Cloudflare-ისაზე შეცვალეთ
3. Cloudflare DNS (Proxy: **DNS only**, ნაცრისფერი ღრუბელი, სანამ GitHub HTTPS-ს გასცემს):
   - `A` @ → 185.199.108.153, 185.199.109.153, 185.199.110.153, 185.199.111.153
   - `CNAME` www → giorgigiorgadze23.github.io
4. GitHub repo → Settings → **Pages → Custom domain** → დომენი → Save → როცა შემოწმდება, **Enforce HTTPS**
5. GitHub repo → Settings → **Secrets and variables → Actions → Variables**:
   - `SITE_URL` = `https://თქვენი-დომენი`
   - `CUSTOM_DOMAIN` = `თქვენი-დომენი`
6. Actions → refresh-and-deploy → **Run workflow**

## 3. გაშვების შემდეგ
- Google Search Console → დომენის დადასტურება (Cloudflare-ში TXT ჩანაწერით) → Sitemap: `/sitemap.xml`
- Cloudflare → Web Analytics → საიტის დამატება (ქუქის გარეშე)
- თუ ბანკების კურსი 2 საათზე მეტხანს არ განახლდა, GitHub მეილზე შეგატყობინებთ (ჩავარდნილი გაშვება)
