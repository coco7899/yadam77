# 77 야담 제작 스킬

> [!WARNING]
> **다운로드 전 사용 권한 안내**
> 이 자료는 제작자가 허락한 범위에서만 사용할 수 있습니다. 사전 허락 없이 사용·복제·수정·재배포하거나 다른 사람에게 공유하지 마세요.

Codex에서 야담 대본, 더빙 원고, 2D 인물과 실사 배경을 사용한 장면 이미지, CapCut 편집 자료, 유튜브 썸네일을 준비하는 Windows용 스킬입니다. 로컬 제작 현황표와 스타일 예시를 함께 제공합니다.

진행현황표는 15단계입니다. 본편 검수 뒤 **10단계 폴더 정리 → 11단계 CapCut 인계 → 12단계 인트로 → 13단계 고정화자 영상 → 14단계 썸네일·업로드 → 15단계 CapCut 소스 확인**으로 이어집니다.

본편 제작이 CapCut 인계까지 끝난 뒤 수정된 장면 이미지가 감지되면 현황표에서 **8~10단계 다시 진행** 또는 **기존 결과 유지**를 선택합니다. 본편 작업 중에는 이미지를 계속 추가할 수 있습니다.

## 다른 Windows PC에 설치

Git, Node.js, Codex 데스크톱을 설치하고, 비공개 저장소에 접근할 수 있는 GitHub 계정으로 인증합니다. PowerShell에서 다음을 실행하세요.

```powershell
$workspace = if (Test-Path -LiteralPath 'D:\1CODEX') { 'D:\1CODEX' } else { Join-Path $env:USERPROFILE 'CodexProjects' }
New-Item -ItemType Directory -Path $workspace -Force | Out-Null
Set-Location -LiteralPath $workspace
git clone https://github.com/coco7899/yadam77.git
Set-Location -LiteralPath (Join-Path $workspace 'yadam77')

$codexRoot = if ($env:CODEX_HOME) { $env:CODEX_HOME } else { Join-Path $env:USERPROFILE '.codex' }
$skillsDir = Join-Path $codexRoot 'skills'
New-Item -ItemType Directory -Path $skillsDir -Force | Out-Null
Copy-Item -LiteralPath '.\77-yadam-capcut-production' -Destination $skillsDir -Recurse -Force
if (!(Test-Path -LiteralPath (Join-Path $skillsDir 'yadam-script-review/SKILL.md'))) {
    Copy-Item -LiteralPath '.\yadam-script-review' -Destination $skillsDir -Recurse -Force
}
```

Codex를 다시 열고 **`$77-yadam-capcut-production`**을 선택하세요. 작업 중인 채팅에서 **77**을 입력하면 같은 현황표를 다시 엽니다. 현황표는 최초 실행 시 작업 루트의 `야담제작소웹`에 준비되며, 처음 열면 사용 권한 안내가 표시됩니다. 기본 작업 루트는 D 드라이브의 `D:\1CODEX` 또는 사용자 폴더의 `CodexProjects`입니다. 별도의 경로를 쓰려면 Codex 시작 전에 사용자 환경 변수 `YADAM_WORKSPACE_ROOT`를 설정하세요.

3단계 독립 검수에는 함께 제공하는 `yadam-script-review`를 사용합니다. 이미 설치된 검수 스킬은 그대로 사용합니다. 첫 대본에는 장별 이야기 전개와 17개 항목 평가표가 함께 나오며, 이후 최종 승인 전까지는 수정할 때마다 최신 평가표가 나옵니다. 이야기 전개는 요청하면 다시 볼 수 있습니다.

기존 설치를 갱신할 때는 저장소에서 `git pull`을 실행한 뒤 위의 스킬 복사 명령을 다시 실행하세요. 이전 현황표 서버가 실행 중이면 종료한 뒤 Codex에서 **77**로 열면 현황표 프로그램이 갱신됩니다. 기존 채팅을 열면 이전 12단계 썸네일·업로드 기록은 13단계로 옮겨지고 새 12단계 고정화자는 미완료로 표시됩니다.

## CapCut 소스 정리

11단계에서 작품 폴더의 CapCut소스에 파일을 준비합니다. 15단계는 이 PC에 저장한 CapCut 초안과 미디어를 현황표에서 한 번 눌러 확인합니다. 모델 호출 없이 동작합니다. 기본 CapCut PC 저장 위치는 자동으로 찾습니다. CapCut 초안 저장 위치를 직접 바꾼 경우 Codex 시작 전에 사용자 환경 변수 CAPCUT_DRAFT_ROOT에 해당 폴더를 지정하세요.

현황표 작업 위치는 YADAM_WORKSPACE_ROOT를 따릅니다. 다른 사람의 프로젝트·계정·세션이 설치에 함께 들어오지 않습니다. 기존 작품을 다른 PC로 옮길 때는 작품 폴더와 CapCut 초안을 사용하는 PC로 옮긴 뒤 해당 PC에서 미디어 연결을 확인하세요.

## 카메라 연출 스킬을 다른 PC에서 사용하기

77 야담 11단계의 카메라 선택·기법명·이동 시간 지침은 77 스킬에 포함되어 있습니다. 77 야담만 사용한다면 위 설치·갱신 절차로 적용됩니다.

카메라 연출 스킬을 다른 영상 작업에서도 따로 쓰려면, 저장소에서 아래 폴더를 위와 같은 Codex 스킬 위치에 복사하고 Codex를 다시 여세요.

```powershell
Copy-Item -LiteralPath '.\resources\cinematic-camera-director' -Destination $skillsDir -Recurse -Force
```

이후 `$cinematic-camera-director`를 선택해 사용합니다. [원본 ZIP](resources/cinematic-camera-director-v2.zip), [스킬 문서](resources/cinematic-camera-director/SKILL.md), [카메라 무빙 가이드](resources/cinematic-camera-director/references/camera-movement-guide.md)도 저장소에서 확인할 수 있습니다.

CapCut 연동과 이미지 생성은 새 PC의 Codex에서 사용할 수 있는 기능과 각 서비스 계정에 따릅니다. 작품 파일과 현황표 세션은 각 PC에 저장되므로, 기존 작품을 이어갈 경우 작업 자료를 별도로 옮긴 뒤 경로를 확인하세요.
