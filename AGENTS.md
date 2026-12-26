# AGENTS.md — ملف التسليم المشترك (Antigravity & Codex)

## طريقة التشغيل ورابط الموقع الحي
- التشغيل المحلي: `node server/stream-server.mjs` (Static + Binary WS `/ws/stream`)
- الاختبارات: `node tests/dsp.test.mjs` (`12/12` ناجحة) و `cargo test --manifest-path rust-dsp-core/Cargo.toml` (`10/10` ناجحة)
- رابط المستودع: `https://github.com/abdulazizaljohani/maqamflow-studio`
- رابط الموقع الحي (GitHub Pages HTTPS): `https://abdulazizaljohani.github.io/maqamflow-studio/`

## آخر تعديل تم اعتماده وتاريخه
- التاريخ: `2026-12-26`
- الملخص: إنشاء المشروع والمستودع العام `abdulazizaljohani/maqamflow-studio`، إصلاح اتجاه عرض `-47¢` داخل الرسم البياني، ودفع النسخة النهائية الكاملة (`56` مقاماً + `Viterbi`، `40` قالباً خليجياً/عربياً + آهات، `8` آلات شرقية، بث `200ms` + `Clock Drift`، خادم `WebSocket` ثنائي `MFST`، `Faust`، `Modal GPU`، `ML`، `Rust core`، والتدقيق القانوني) مع تفعيل النشر الآلي عبر GitHub Pages.

## المشكلة العالقة أو الخطوة القادمة
- الحالة: منشور ومتحقق بالكامل برمجياً وبصرياً.
- الخطوات الخارجية لتشغيل V2/V3 على نطاق SaaS عالمي: تسجيل أصول الاستوديو `100% Work-for-Hire Buyout` (عينات SFZ + 40 قالباً حياً + جلسات مكساج لتدريب DMC)، وحساب GPU (`L40S / H100`) على Modal أو RunPod.
