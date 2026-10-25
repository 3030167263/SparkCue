"""Package only the accepted 0.5.17 working snapshot and Windows artifact."""
from pathlib import Path
import hashlib, json, shutil, subprocess, zipfile
from datetime import datetime, timezone
root=Path(__file__).resolve().parents[1]
work=root/'work'/'0.5.17'
read=lambda p:json.loads(p.read_text(encoding='utf-8-sig'))
sha=lambda p:hashlib.sha256(p.read_bytes()).hexdigest()
regression=read(work/'two-theme-release-regression'/'accepted-result.json')
checks=read(work/'two-theme-release-checks'/'result.json')
assert regression['passed'] and checks['passed']
assert regression['packageSha256']==checks['packageSha256']==sha(root/'dist/win-unpacked/resources/app.asar')
verification=read(root/'work/0.5.17-fit-artifact-verification.json')
assert verification['passed'] and verification['expectedVersion']=='0.5.17'
assert verification['sha256'].lower()==sha(root/'dist/windows.software.exe')
review=read(work/'two-theme-release-checks/themes/review.json')
layout=read(work/'two-theme-release-checks/layout/result.json')
assert review['passed'] and layout['passed']
assert all(not x.get('layoutOverlaps') for x in review['surfaces'])
output=root.parents[1]/'outputs'/'0.5.17-品牌与等比缩放-20261025'
assert not output.exists(), '交付目录已存在。保留原目录，另选新的交付目录。'
output.mkdir()
shutil.copy2(root/'dist/windows.software.exe',output/'windows.software.exe')
for source,name in [
 ('docs/0.5.17-acceptance.md','中文验收记录.md'),
 ('docs/0.5.17-release-notes.md','更新说明.md'),
 ('docs/0.5.17-layout-acceptance.md','等比缩放与排版检查.md'),
 ('docs/0.5.17-asr-and-token-report.md','输出额度与中英混说检查.md'),
 ('docs/0.5.17-navigation-audit.md','导航与入口检查.md'),
 ('docs/0.5.17-code-review.md','提交前Review.md'),
 ('docs/0.5.17-verification.json','验收摘要.json'),
 ('design-qa.md','设计QA.md')]:shutil.copy2(root/source,output/name)
brand=output/'品牌资源';brand.mkdir()
for source,name in [('src/renderer/src/assets/sparkcue-mark.svg','SparkCue-线稿.svg'),('assets/sparkcue.png','SparkCue-图标.png'),('build/windows-application.ico','SparkCue-Windows.ico')]:shutil.copy2(root/source,brand/name)
shots=output/'界面截图';shots.mkdir()
for source,name in [
 ('themes/clear-live-ready.png','01-面试准备.png'),
 ('themes/dark-live-running.png','02-面试进行中.png'),
 ('themes/dark-documents-0.png','03-资料库-深灰.png'),
 ('themes/clear-document-preview.png','04-资料预览.png'),
 ('brand/clear.png','05-灰白主题.png'),('brand/dark.png','06-深灰主题.png'),
 ('layout/clear-新建项目-1920x1080.png','07-新建项目对齐.png'),
 ('layout/clear-设置-AI 回答-1920x620.png','08-宽矮窗口.png'),
 ('layout/clear-实时面试-900x620.png','09-小窗口.png')]:shutil.copy2(work/'two-theme-release-checks'/source,shots/name)
proof=output/'验收数据';proof.mkdir()
for source,name in [
 ('two-theme-release-regression/accepted-result.json','35项回归.json'),
 ('two-theme-release-checks/result.json','最终包专项.json'),
 ('two-theme-release-checks/layout/result.json','尺寸与排版.json'),
 ('two-theme-release-checks/themes/review.json','双主题审查.json'),
 ('two-theme-release-checks/portable/result.json','便携包资源.json'),
 ('two-theme-release-checks/dialog/result-dom.json','弹窗关闭.json'),
 ('two-theme-release-checks/document-heading/result.json','文件名排版.json'),
 ('asr-codeswitch/result.json','中英混说.json'),
 ('voiceprint-packaged/result.json','实际服务声纹链路.json')]:shutil.copy2(work/source,proof/name)
shutil.copy2(root/'work/0.5.17-fit-artifact-verification.json',proof/'Windows文件验证.json')
files=subprocess.check_output(['git','ls-files','--cached','--others','--exclude-standard','-z'],cwd=root).decode('utf8').split('\0')
files=sorted({f for f in files if f and (root/f).is_file()})
assert not any(f.startswith(('work/','dist/','node_modules/','.git/')) or Path(f).name in ['provider-secrets.json','interview-state.json','.env'] for f in files)
source_manifest={'version':'0.5.17','baseCommit':subprocess.check_output(['git','rev-parse','HEAD'],cwd=root,text=True).strip(),'includesWorkingTreeChanges':bool(subprocess.check_output(['git','status','--porcelain'],cwd=root,text=True).strip()),'files':[{'path':f,'bytes':(root/f).stat().st_size,'sha256':sha(root/f)} for f in files]}
archive=output/'SparkCue-0.5.17-源码.zip'
with zipfile.ZipFile(archive,'x',zipfile.ZIP_DEFLATED,compresslevel=6) as z:
 for f in files:z.write(root/f,'SparkCue-0.5.17/'+f)
 z.writestr('SparkCue-0.5.17/source-manifest.json',json.dumps(source_manifest,ensure_ascii=False,indent=2))
with zipfile.ZipFile(archive) as z:
 assert z.testzip() is None
 for item in source_manifest['files']:assert hashlib.sha256(z.read('SparkCue-0.5.17/'+item['path'])).hexdigest()==item['sha256']
manifest={'version':'0.5.17','generatedAt':datetime.now(timezone.utc).isoformat(),'packageSha256':regression['packageSha256'],'windowsSigned':False,'regressionCases':len(regression['results']),'themeSurfaces':len(review['surfaces']),'layoutCases':len(layout['surfaces']),'sourceFiles':len(files),'paidCalls':3,'files':[{'path':p.relative_to(output).as_posix(),'bytes':p.stat().st_size,'sha256':sha(p)} for p in sorted(output.rglob('*')) if p.is_file()]}
(output/'交付清单.json').write_text(json.dumps(manifest,ensure_ascii=False,indent=2),encoding='utf8')
(output/'SHA256SUMS.txt').write_text(''.join(sha(p)+'  '+p.relative_to(output).as_posix()+'\n' for p in sorted(output.rglob('*')) if p.is_file() and p.name!='SHA256SUMS.txt'),encoding='utf8')
for item in manifest['files']:assert sha(output/item['path'])==item['sha256']
print(json.dumps({'output':str(output),'files':len(manifest['files']),'sourceFiles':len(files),'passed':True},ensure_ascii=False))
