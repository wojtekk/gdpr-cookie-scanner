---
"@slashgear/gdpr-cookie-scanner": patch
---

Swedish third-parties check now matches "våra 47 partners". Sourcepoint inserts the partner count between "våra" and "partners", which the adjacent-words pattern missed, so Blocket was wrongly reported as missing "third-parties".
