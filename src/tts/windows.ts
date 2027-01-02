import { execFile } from 'node:child_process';
import { join } from 'node:path';

// 개발용 임시 어댑터. 운영체제에 설치된 한국어 음성의 출력물 이용권은 미확인이다.
// 문장은 표준 입력으로만 받는다. 명령줄과 환경 변수에는 음성 내용도 컨트롤러 인증 정보도 넣지 않는다.
const SCRIPT = `
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Speech
$s = New-Object System.Speech.Synthesis.SpeechSynthesizer
$ko = [Globalization.CultureInfo]::GetCultureInfo('ko-KR')
$voice = $s.GetInstalledVoices($ko) | Where-Object Enabled | Select-Object -First 1
if (!$voice) { exit 1 }
$s.SelectVoice($voice.VoiceInfo.Name)
$audio = New-Object IO.MemoryStream
$s.SetOutputToWaveStream($audio)
$reader = [IO.StreamReader]::new([Console]::OpenStandardInput(), [Text.Encoding]::UTF8)
$s.Speak($reader.ReadToEnd())
$s.Dispose()
$audio.WriteTo([Console]::OpenStandardOutput())
`;

/** 문장마다 독립 프로세스로 합성한다. 취소된 합성이 다음 발화를 붙잡지 않도록 신호를 자식에게 연결한다. */
export function windowsVoice(text: string, signal: AbortSignal): Promise<Buffer> {
  const { SystemRoot, TEMP, TMP, USERPROFILE } = process.env;
  if (process.platform !== 'win32' || !SystemRoot) throw new Error('Windows voice unavailable');
  const exe = join(SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  return new Promise((resolve, reject) => {
    const child = execFile(exe, ['-NoProfile', '-NonInteractive', '-Command', SCRIPT], {
      signal, windowsHide: true, encoding: 'buffer', maxBuffer: 16 * 1024 * 1024,
      env: { SystemRoot, TEMP, TMP, USERPROFILE },
    }, (error, bytes) => error ? reject(error) : resolve(bytes));
    child.stdin!.on('error', reject).end(text);
  });
}
