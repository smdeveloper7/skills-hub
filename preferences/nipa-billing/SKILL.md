---
name: nipa-billing
description: >-
  NIPA AI 구독(Claude, ChatGPT, Google/Gemini) 결제내역을 Ego Lite 다중 프로필로
  자동 접속해 인보이스·영수증 PDF 및 캡처를 수집하고, NIPA_AI구독_결제내역.xlsx의
  월별 탭(YYYY_MM)과 파일 링크를 업데이트하며, 필요 시 회신용 ZIP까지 생성할 때 사용.
  "이번달 결제내역 정리해줘", "12월 구독 인보이스 뽑아줘", "구독 영수증 캡처해줘",
  "결제 엑셀 업데이트해줘", "회신용 zip 만들어줘" 같은 요청에 활성화.
---

# nipa-billing — NIPA AI 구독 결제내역 수집 · 엑셀 업데이트 · 회신 ZIP

Ego Lite 다중 프로필을 순회해 Claude / ChatGPT / Google(Gemini) 결제 내역을 수집하고,
설정된 결제 폴더(`<baseDir>`)와 엑셀 파일(`<excelFile>`)을 월별 탭(`YYYY_MM`) 구조로 유지한다.

## 기본 경로 및 프로필 구성 (`~/.secrets/skills/nipa-billing.json`)

- 개인 경로·엑셀 파일명·프로필 매핑은 저장소 밖 `~/.secrets/skills/nipa-billing.json`(양식: `config.example.json`) 또는 환경변수(`NIPA_BILLING_BASE_DIR`, `NIPA_BILLING_CONFIG`, `NIPA_BILLING_YEAR`, `NIPA_BILLING_MONTH`)로 설정한다.
- **하위 폴더 구조** (`<baseDir>` 아래):
  - `claude/<M>월/` (인보이스 PDF + 영수증 PDF + 결제 화면 캡처 PNG)
  - `gpt/<M>월/` (인보이스 PDF + 영수증 PDF + 결제 화면·Stripe 캡처 PNG)
  - `gemini/<M>월/` (Google 결제 센터 거래 세부정보 캡처 PNG)

### Ego Lite 프로필 매핑 (이름으로 조회 — `Profile N` ID 하드코딩 금지)

- 수집 대상 프로필·계정명·서비스 목록은 `~/.secrets/skills/nipa-billing.json`의 `profiles` 배열에서 읽는다.
- 사용자가 새 구독 프로필을 추가하거나 제외를 요청하면 해당 로컬 JSON의 `profiles` 배열만 수정한다.

---

## 실행 절차

### 1단계: 대상 월 확정 및 ego-browser 준비
1. 대상 연·월(`targetYear`, `targetMonth`)을 정한다. 명시되지 않았으면 현재 월(또는 직전 완료 월)을 사용자 맥락에 맞춰 결정한다.
2. `ego-browser` 스킬 지침에 따라 먼저 `ego-browser skill`을 확인한다.
3. `~/.secrets/skills/nipa-billing.json`의 `targetYear`, `targetMonth`, `profiles`(필요 시)를 업데이트하거나 환경변수(`NIPA_BILLING_YEAR`, `NIPA_BILLING_MONTH`)를 지정한다.

### 2단계: 프로필별 결제내역 추출 (`ego-browser`)
아래 명령으로 수집 스크립트를 실행한다(`$SKILL` = 스킬 폴더 경로):

```powershell
ego-browser nodejs -e "await import('file:///' + process.env.HOME.replace(/\\\\/g,'/') + '/.agents/skills/nipa-billing/scripts/collect_billing.mjs')"
```

스크립트가 수행하는 작업:
- `profiles()`로 등록된 프로필 ID를 동적으로 매칭해 프로필별 TaskSpace를 열고 작업 후 `finish({ keep: [] })`로 닫는다.
- **Claude (`https://claude.ai/settings/billing`)**:
  - 로그인/온보딩 리다이렉트 시 건너뛰고 `needsAuth`에 기록한다(임의 입력 금지).
  - 대상 월 청구서 행을 찾아 화면 캡처 + `pay.stripe.com/invoice/.../pdf?s=ap` → `invoice.stripe.com/i/...?s=ap`로 변환해 **인보이스 PDF + 영수증 PDF** 모두 다운로드.
- **ChatGPT (`https://chatgpt.com/settings/billing`)**:
  - 결제 화면 캡처 + 대상 월 Stripe 청구서 페이지 열어 **인보이스 PDF + 영수증 PDF** + Stripe 캡처 저장.
- **Google / Gemini (`https://payments.google.com/gp/w/home/activity`)**:
  - 대상 월의 `Google One` (`Google AI Ultra`) 행 클릭 → `Emulation.setDeviceMetricsOverride({ width: 1440, height: 1100, deviceScaleFactor: 1, mobile: false })`로 결제수단·거래 ID까지 잘리지 않게 캡처 후 오버라이드 해제.
- 추출 결과는 `<TEMP>\nipa_billing_YYYY_MM.json`에 저장된다.

> **로그아웃/온보딩/2FA 발견 시**: 해당 프로필의 TaskSpace만 열어 `handOff()`로 제어권을 넘기고 사용자 로그인 완료 후 재실행한다. 자격 증명을 추측하거나 우회하지 않는다.

### 3단계: 엑셀 업데이트 (`NIPA_AI구독_결제내역.xlsx`)
수집된 JSON으로 엑셀을 업데이트한다:

```powershell
python "$HOME\.agents\skills\nipa-billing\scripts\update_excel.py" --month YYYY-MM --input "$env:TEMP\nipa_billing_YYYY_MM.json"
```

엑셀 규칙 (인보이스 기준 간편 형식):
- **탭 구성**: `요약`, `2026_07`, `2026_08`, ... (월별 `YYYY_MM` 오름차순 유지)
- **컬럼 (8열)**: `결제일자 | 서비스 | 계정 | 구독 내역 | 통화 | 결제금액 | 카드번호 | 영수증 파일`
- **추정치·환율·카드청구금액 열 없음**: 인보이스 금액 그대로(`원화` → `₩#,##0`, `달러` → `$#,##0`)만 기입.
- **중복 방지**: 같은 `(결제일자, 서비스, 계정)` 또는 같은 `영수증 파일` 경로가 이미 있으면 덮어쓰기(갱신)하고 중복 행을 만들지 않는다.
- **파일 링크**: `H`열에 `=HYPERLINK("<상대경로>", "<파일명>")` 삽입.
- **합계**: 각 월 탭 하단에 `원화 합계` / `달러 합계` 수식, `요약` 탭 자동 갱신.
- **잠금 처리**: Excel에서 파일이 열려 있어 `PermissionError`가 나면 사용자에게 Excel을 닫아달라고 안내한다.

### 4단계: (선택) 회신용 ZIP 패키징
사용자가 회신용 압축 파일을 요청한 경우 실행한다:

```powershell
python "$HOME\.agents\skills\nipa-billing\scripts\make_reply_zip.py" --month YYYY-MM
```

- 파일명 규칙: `YY_MM_DD_서비스_카드번호_계정.pdf`
- Claude/ChatGPT는 `Invoice PDF + Receipt PDF`를 2페이지 단일 PDF로 병합, Gemini PNG는 PDF로 변환해 `<baseDir>/회신_인보이스_영수증_YYMMDD.zip` 생성.
- 특정 계정 제외가 필요하면 `--exclude <계정명>` 옵션을 사용한다.

---

## 검증 체크리스트
1. 수집 결과 JSON에서 `needsAuth` 또는 `errors` 항목이 없는지 확인한다.
2. 새로 저장된 캡처 이미지(특히 Gemini 거래 세부정보)를 열어 금액·결제수단·거래 ID가 잘리지 않았는지 확인한다.
3. `update_excel.py` 실행 후 추가/갱신된 건수와 `요약` 탭 월 목록을 사용자에게 표로 보고한다.
4. 모든 `ego-browser` TaskSpace가 `finish({ keep: [] })`로 닫혔는지 확인한다.
