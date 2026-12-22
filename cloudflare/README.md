# Cloudflare Worker: განახლება და ელფოსტის შეტყობინებები

Worker ორ საქმეს აკეთებს:
1. ყოველ 30 წუთში GitHub-ზე კურსების განახლებას იწყებს.
2. ყოველ 30 წუთში ამოწმებს ელფოსტის შეტყობინებებს და წერილს უგზავნის მათ, ვისი ზღვარიც მიღწეულია.

Worker-ის მისამართის გახსნისას ჩანს ბოლო განახლება და ბოლო cron-ის შედეგი (`last cron: …`). შეცდომაც იქ გამოჩნდება.

## რა უნდა წინასწარ
- **საკუთარი დომენი, დამატებული Cloudflare-ში.** წერილები ამ დომენიდან წავა, მაგალითად `alerts@თქვენი-დომენი.ge`.
- **Resend-ის ანგარიში** (resend.com, უფასო: დღეში 100 წერილი, თვეში 3,000).

## ნაბიჯები
1. **Resend:** Domains → Add Domain → თქვენი დომენი. Resend DNS ჩანაწერებს მოგცემთ: დაამატეთ ისინი Cloudflare-ში (DNS → Records) და დაელოდეთ „Verified“-ს. შემდეგ API Keys → Create (Sending access) → დააკოპირეთ.
2. **KV:** Cloudflare → Storage & Databases → KV → Create → სახელი `rate-compare-alerts`.
3. **Worker:** Workers & Pages → rate-compare-cron → Edit code → ჩასვით `cloudflare/worker.js` მთლიანად → Deploy.
4. **Worker → Settings → Bindings:** Add → KV namespace → Variable name `ALERTS`, namespace `rate-compare-alerts`.
5. **Worker → Settings → Variables and Secrets:**
   - `RESEND_KEY` (Secret): Resend-ის გასაღები
   - `MAIL_FROM` (Text): `საუკეთესო კურსი <alerts@თქვენი-დომენი.ge>`
   - `SITE_URL` (Text): `https://თქვენი-დომენი.ge`
   - `GITHUB_TOKEN` (Secret) უკვე არსებობს, ნუ შეცვლით.
6. **Worker → Settings → Triggers:** Cron `*/30 * * * *` უნდა იყოს.
7. **GitHub → repo → Settings → Secrets and variables → Actions → Variables:** `ALERTS_API` = Worker-ის მისამართი (მაგ. `https://rate-compare-cron.….workers.dev`). შემდეგ Actions → refresh-and-deploy → Run workflow.

მე-7 ნაბიჯამდე საიტზე ძველი ფორმა რჩება (ბრაუზერში შეტყობინება, ელფოსტის ველის გარეშე).
