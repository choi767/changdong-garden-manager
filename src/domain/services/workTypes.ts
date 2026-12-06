const preparationOptions = [
  "두둑만들기", "멀칭", "미생물", "물주기", "방제(토양살충)", "방제(토양살균)", "방제(토양 수작업벌레잡기)",
  "비료(밭준비)", "비료(퇴비)", "잡초매트", "잡초제거", "제초제(엽면)", "제초제(발아억제)", "흙 보충"
];

export const WORK_TYPE_OPTIONS = [
  ...[...preparationOptions, "가지치기", "로터리", "방제(살충제)", "방제(살균제)",
    "비료(추비)", "솎아내기", "심기(묘종)", "심기(파종)", "줄로묶어주기", "지지대 설치"].sort((a, b) => a.localeCompare(b, "ko")),
  "직접입력"
];

export const PREPARATION_WORK_TYPES = ["경운(로터리 포함)", ...preparationOptions, "직접입력"];
