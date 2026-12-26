# AGENTS.md — ملف التسليم المشترك (Antigravity & Codex)

## طريقة التشغيل ورابط الموقع الحي
- التشغيل المحلي: `python3 -m http.server 8080` (ثم فتح `http://localhost:8080`)
- الاختبارات: `node tests/dsp.test.mjs` و `cargo test --manifest-path rust-dsp-core/Cargo.toml`
- رابط الموقع الحي / المستودع: قيد الرفع — يحتاج ربط Project في Antigravity أو إنشاء مستودع `abdulazizaljohani/maqamflow-studio` ثم تفعيل GitHub Pages (ملف `.github/workflows/pages.yml` جاهز).

## آخر تعديل تم اعتماده وتاريخه
- التاريخ: `2026-12-26`
- الملخص: تأسيس المرحلة الأولى الكاملة من MaqamFlow Studio (AudioWorklet خام، GCC-PHAT + FDKF + DTD، محرك المقام 240 خانة مع `score_vec` وقالب قفلات مستقل `T_cad`، مصحح TD-PSOLA حافظ للعُرَب، توزيع هيتروفوني ولوازم قانون/ناي مع فحص مسافة البيدال الآمنة، مكساج 148 معامل + EBU R128 مغلق، تصدير WAV 24-bit / `.scl` / `.json`، ونواة `rust-dsp-core`).

## المشكلة العالقة أو الخطوة القادمة
- الحالة: محلياً جاهز ومختبر؛ تعذر إنشاء مستودع GitHub آلياً بسبب `GraphQL: Resource not accessible by integration` في التوكن الحالي وعدم وجود المحادثة داخل Project. الخطوة القادمة: دفع الفرع إلى مستودع GitHub وتفعيل Pages، ثم البدء بربط حاويات GPU للمرحلتين 2 و3 (`Mel-Band RoFormer TensorRT`, `FCPE`, `libsfizz`, `ACE-Step 1.5 Maqam-LoRA`).
