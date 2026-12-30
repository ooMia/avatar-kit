const LABELS = {
  caught: '통과', survived: '실패: 망가뜨려도 테스트가 모두 통과', stale: '확인 안 함: 가리키는 코드가 정확히 한 곳이 아님',
  error: '확인 안 함: 값 비교가 아닌 오류로만 실패', timeout: '확인 안 함: 시간 초과', unchecked: '확인 안 함: 검사 시간 부족',
  red: '통과: 이전 src에서 값 비교로 실패', guards: '통과: 망가뜨린 코드에서 값 비교로 실패',
  'fake-red': '확인 안 함: 이전 src에서 값 비교가 아닌 이유로 실패', 'never-failed': '확인 안 함: 한 번도 실패하지 않음',
};
const LINE_LABELS = { ...LABELS, survived: '지워도 테스트가 모두 통과' };

const cell = text => String(text).replaceAll('|', '\\|').replaceAll('\n', ' ');
const code = text => `<code>${cell(text).replaceAll('&', '&amp;').replaceAll('<', '&lt;')}</code>`;
const row = cells => `| ${cells.join(' | ')} |`;
const table = (heads, rows) => [row(heads), row(heads.map(() => '---')), ...rows].join('\n');

const countBy = items => {
  const counts = {};
  for (const { status } of items) counts[status] = (counts[status] ?? 0) + 1;
  return counts;
};
// 지운 뒤 오류나 시간 초과가 난 줄은 테스트가 알아챘으므로 목록에 올리지 않고 개수만 센다.
const needsReview = ({ status }) => status === 'survived' || status === 'unchecked';
const unproven = ({ status }) => status === 'never-failed' || status === 'fake-red';

/** 결과를 사람이 읽는 표로 바꾼다. 확인하지 못한 항목을 통과와 섞지 않는다. */
export function toMarkdown({ blocked, baseline, contracts, newTests, lines, unparsable }) {
  const parts = [`## PR 검사: ${blocked ? '실패' : '통과'}`];
  if (baseline.length) {
    parts.push(`원래 코드에서 테스트가 통과하지 않아 나머지 검사를 하지 않았습니다: ${baseline.map(cell).join(', ')}`);
    return parts.join('\n\n') + '\n';
  }
  parts.push('### 핵심 계약 (병합을 막음)', contracts.length
    ? table(['약속', '결과', '실패한 테스트'], contracts.map(({ promise, status, failedTests }) =>
      row([cell(promise), LABELS[status], failedTests.map(cell).join('<br>')])))
    : '등록된 계약이 없습니다.');
  parts.push('### 새 테스트의 Red (알림만)', newTests.length
    ? table(['새 테스트', '결과'], newTests.map(({ name, status }) => row([cell(name), LABELS[status]])))
    : '이전 커밋에 없던 이름의 테스트가 없습니다. 이름을 그대로 두고 내용만 바꾼 테스트는 구별하지 못합니다.');
  const counts = countBy(lines);
  parts.push('### 바뀐 줄 삭제 (알림만)',
    `한 줄씩 지운 코드 ${lines.length}개: 값 비교로 잡음 ${counts.caught ?? 0}, 오류로 실패 ${counts.error ?? 0}, `
    + `시간 초과 ${counts.timeout ?? 0}, 살아남음 ${counts.survived ?? 0}, 확인 안 함 ${counts.unchecked ?? 0}. `
    + `한 줄만 지우면 문법이 깨져 시험하지 못한 줄 ${unparsable.length}개.`);
  const review = lines.filter(needsReview);
  if (review.length) {
    parts.push(table(['위치', '지운 줄', '결과'], review.map(({ file, line, code: text, status }) =>
      row([`${cell(file)}:${line}`, code(text), LINE_LABELS[status]]))));
  }
  return parts.join('\n\n') + '\n';
}

const escapeData = text => text.replaceAll('%', '%25').replaceAll('\r', '%0D').replaceAll('\n', '%0A');
const escapeProperty = text => escapeData(text).replaceAll(':', '%3A').replaceAll(',', '%2C');

/** GitHub의 PR 화면에 띄울 오류와 경고 명령을 만든다. */
export function toAnnotations({ baseline, contracts, newTests, lines }) {
  return [
    ...baseline.map(problem => `::error::${escapeData(`원래 코드의 테스트 실패: ${problem}`)}`),
    ...contracts.filter(({ status }) => status !== 'caught').map(({ promise, file, status }) =>
      `::error file=${escapeProperty(file)}::${escapeData(`핵심 계약 "${promise}" ${LABELS[status]}`)}`),
    ...newTests.filter(unproven).map(({ name, status }) => `::warning::${escapeData(`새 테스트 "${name}" ${LABELS[status]}`)}`),
    ...lines.filter(({ status }) => status === 'survived').map(({ file, line }) =>
      `::warning file=${escapeProperty(file)},line=${line}::이 줄을 지워도 테스트가 모두 통과합니다`),
  ];
}
