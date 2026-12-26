# مقام فلو ستوديو — MaqamFlow Studio (المواصفات البحثية الكاملة)

منصة إنتاج وتوزيع ومكساج صوتي مؤتمتة فورية للموسيقى العربية والخليجية (الشيلات، الإنشاد، السامري، الخبيتي، العرضة، والأغنية العربية الكاملة) — **مع الحفاظ بنسبة 100% على الموجة الصوتية البشرية الأصلية (`PCM`) دون استنساخ أو إعادة تخليق موجي**.

## ما تم بناؤه وتحقيقه وفق البحث الكامل
- **56 مقاماً عربياً وخليجياً وعراقياً ويمنياً** (`js/dsp/maqam-catalog-56.js`) + مصفوفة **`240-bin KDE`** بقالب قفلات مستقل `T_cad` وتنقيح قمة القرار على **`score_vec`** + متتبع التحولات بين الأجناس **`Viterbi`** (`js/dsp/viterbi-modulation.js`).
- **40 قالباً إيقاعياً معيارياً مملوكاً بالكامل** (`js/dsp/rhythm-kits-40.js`) عبر 6 عائلات (`سامري 3/4`، `سامري 4/4`، `شيلات ومسحوب`، `خبيتي`، `عرضة نجدية`، `إنشاد وموال`) مع طبقات **آهات بشرية** وصفر عينات من `Splice` أو `Loopmasters`.
- **8 آلات شرقية متكاملة** (`js/dsp/arrangement.js`): عود، قانون، ناي، كولة، ربابة، كمانات عربية، تشيللو، باص مقامي + كورال آهات + مبدل **المسار `5-أ` / المسار `5-ب`** + فحص مسافة البيدال الآمنة (`700±25` أو `500±25` سنت) + تصدير `.scl`.
- **البث المتدفق صفري الانتظار `200 ms`** (`js/dsp/streaming-engine.js` + `worklet/capture-processor.js` + `server/stream-server.mjs`): تتبع **`Clock Drift (ppm)`** بأسلوب `WebRTC AEC3`، وتجهيز مسبق أثناء الغناء، وخادم `WebSocket` ثنائي كـ fallback لـ `WebTransport`.
- **عزل التسرب وتصحيح النغمة والمكساج المغلق**: `GCC-PHAT` + `FDKF` مع **`DTD`** (`ERLE = 17.53 dB` في الاختبار)، ومصحح `TD-PSOLA` حافظ للعُرَب، و148 بارامتراً قابلاً للتفسير، و`EBU R128` ثنائي مغلق (`-10.55 LUFS / -1.18 dBTP`).
- **رسوم البحث التفاعلية الثلاثة** (`js/research-charts.js`): مقارنة المسارات الخمسة والتكلفة عند 100 ألف أغنية، تفكيك ميزانية الـ 12 مرحلة (`1,478 / 2,928 ms`)، وخطأ `12-TET (-47¢)` مقابل المحرك المقامي (`0¢`).
- **كود الإنتاج السحابي والعتادي الجاهز بالمستودع**:
  - `rust-dsp-core/` — نواة Rust قياسية (بروتوكول `MFST`, `ClockDriftTracker`, `DoubleTalkDetector`, `Viterbi`, `Beat-Grid Phase Locker` لإصلاح `Issue #117`, `ParamMatrix148`) — `10/10` اختبارات ناجحة دون تحذيرات.
  - `dsp-faust/maqamflow_console.dsp` — كود Faust الأصلي للسلسلة ذات الـ 8 مراحل.
  - `gpu-workers/modal_app.py` — عمال `Modal Serverless GPU` (`Mel-Band RoFormer FP16` على `L40S`, `FCPE`, و`ACE-Step 1.5 Maqam-LoRA` على `H100`).
  - `ml-training/` — سكربتات تدريب `ONNX DMC (NablAFx / dasp-pytorch)` و`ACE-Step 1.5 Maqam-LoRA`.
  - `docs/LEGAL-IP-AUDIT.md` — التدقيق القانوني الشامل وقائمة الأصول الخارجية المطلوبة.

## التشغيل والاختبارات
```bash
node tests/dsp.test.mjs
cargo test --manifest-path rust-dsp-core/Cargo.toml
python3 -m py_compile gpu-workers/modal_app.py ml-training/train_dmc_nablafx.py ml-training/train_maqam_lora_acestep.py
node server/stream-server.mjs
```
