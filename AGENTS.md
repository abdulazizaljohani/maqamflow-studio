# AGENTS.md — ملف التسليم المشترك (Antigravity & Codex)

## طريقة التشغيل ورابط الموقع الحي
- التشغيل الكامل (Static + Binary WS `/ws/stream`): `node server/stream-server.mjs`
- الاختبارات: `node tests/dsp.test.mjs` (`12/12` ناجحة) و `cargo test --manifest-path rust-dsp-core/Cargo.toml` (`10/10` ناجحة)
- رابط المستودع / الموقع الحي: جاهز للرفع إلى `abdulazizaljohani/maqamflow-studio` وتفعيل GitHub Pages عبر `.github/workflows/pages.yml` فور إنشاء المستودع أو وضع المحادثة داخل Project.

## آخر تعديل تم اعتماده وتاريخه
- التاريخ: `2026-12-26`
- الملخص: ترقية المشروع لتحقيق جميع المتطلبات البرمجية والمعمارية في بحث Gemini المرجعي (`https://share.gemini.google/tQyKlHe0C9qX`): 56 مقاماً + متتبع Viterbi للأجناس، 40 قالباً خليجياً/عربياً + آهات، 8 آلات شرقية، مبدل المسار 5-أ / 5-ب، محرك بث 200ms + Clock Drift، خادم WebSocket ثنائي (`MFST`)، كود Faust DSP، عمال Modal GPU، سكربتات تدريب `ONNX DMC` و`ACE-Step 1.5 Maqam-LoRA`، رسوم المقارنة الثلاثة، التدقيق القانوني `LEGAL-IP-AUDIT.md`، ونواة Rust موسعة.

## المشكلة العالقة أو الخطوة القادمة
- الحالة: جميع الاختبارات البرمجية (`12 JS + 10 Rust + 3 Python syntax`) ناجحة 100%.
- المتطلبات غير البرمجية لإطلاق V2/V3 تجارياً: تسجيل الاستوديو البشري بعقود `100% Work-for-Hire Buyout` (عينات SFZ + 40 قالباً حياً + جلسات مكساج لتدريب DMC)، وحساب GPU (`L40S / H100`) على Modal أو RunPod، وتدقيق رخصة كل ملف أوزان (`Checkpoint`) لـ Mel-Band RoFormer قبل الاستخدام التجاري.
