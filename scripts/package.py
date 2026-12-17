"""Package pinned Electron archives. Build both Mac architectures from macOS."""
import xml.etree.ElementTree as ET
import hashlib, json, os, pathlib, plistlib, shutil, struct, subprocess, sys, tempfile, zipfile, zlib
P=pathlib.Path
root=P(__file__).resolve().parent.parent
os.chdir(root)
dist=root/'dist'
dist.mkdir(exist_ok=True)
pkg=json.loads(P('package.json').read_text())
version=pkg['devDependencies']['electron']
checks=json.loads(P('node_modules/electron/checksums.json').read_text())
def call(*args):subprocess.run(list(map(str,args)),check=True)
def runtime(target):
    name=f'electron-v{version}-{target}.zip'
    caches=[root/'runtimes',P.home()/'Library/Caches/electron',P.home()/'.cache/electron',P(os.environ.get('LOCALAPPDATA',root/'runtimes'))/'electron/Cache']
    for cache in caches:
        for f in cache.glob('**/'+name):
            if hashlib.sha256(f.read_bytes()).hexdigest()==checks[name]:return f
    raise RuntimeError('Place the official '+name+' in runtimes/ (must match Electron checksums).')
def encode_png(n,buf):
    def chunk(typ,data): return struct.pack('>I',len(data))+typ+data+struct.pack('>I',zlib.crc32(typ+data))
    return b'\x89PNG\r\n\x1a\n'+chunk(b'IHDR',struct.pack('>IIBBBBB',n,n,8,6,0,0,0))+chunk(b'IDAT',zlib.compress(buf))+chunk(b'IEND',b'')

def png(n):
    buf=bytearray()
    for y in range(n):
        buf.append(0)
        for x in range(n):
            u=(x+.5)*36/n-18;v=(y+.5)*36/n-18
            a=max(0,min(1,.5+(9-(max(0,abs(u)-7)**2+max(0,abs(v)-7)**2)**.5)*n/36))
            # Four parallel cuts echo the mark in the application toolbar.
            m=min(max(abs(u+v*.54-i*5.3)-1.8,abs(v)-h) for i,h in zip((-1.5,-.5,.5,1.5),(5.2,8,8,5.2)))
            t=max(0,min(1,.5-m*n/36))
            buf.extend([int((1-t)*c+t*d) for c,d in zip((36-v*.4,37-v*.4,34-v*.4),(255,119,73))]+[int(a*255)])
    return encode_png(n,buf)

def icon(dest):
    # Use the exact four polygons and color displayed in the application header.
    mark=ET.parse(root/'ui/mark.svg').getroot()
    polygons=[[tuple(map(float,p.split(','))) for p in shape.attrib['points'].split()] for shape in mark]
    orange=bytes.fromhex(mark.attrib['fill'].lstrip('#'))
    size=1024
    pixels=bytearray()
    for y in range(size):
        pixels.append(0)
        # A scan line intersects each of the slanted bars at two edges.
        v=(y+.5-size/2)/16+14
        spans=[]
        for poly in polygons:
            edges=[512+16*(x0+(x1-x0)*(v-y0)/(y1-y0)-21)
                   for (x0,y0),(x1,y1) in zip(poly,poly[1:]+poly[:1])
                   if min(y0,y1)<=v<max(y0,y1)]
            if edges:spans.append((min(edges),max(edges)))
        for x in range(size):
            dx=max(0,abs(x+.5-512)-218)
            dy=max(0,abs(y+.5-512)-218)
            distance=(dx*dx+dy*dy)**.5-194
            alpha=max(0,min(1,.5-distance))
            if not alpha:
                pixels.extend(bytes(4))
                continue
            gloss=round(17*(.5-y/1024)+max(0,1-abs(distance+1)/2)*17)
            background=(36+gloss,37+gloss,36+gloss)
            coverage=max((min(x+1,right)-max(x,left) for left,right in spans),default=0)
            if coverage>0:
                pixels.extend(round(base+(ink-base)*coverage) for base,ink in zip(background,orange))
            else:pixels.extend(background)
            pixels.append(round(255*alpha))
    # Mac icon family, with both standard and Retina representations.
    entries=[('icp4',16),('icp5',32),('ic07',128),('ic08',256),('ic09',512),
             ('ic11',32),('ic12',64),('ic13',256),('ic14',512),('ic10',1024)]
    images={size:encode_png(size,pixels)}
    with tempfile.TemporaryDirectory(dir=dist) as tmp:
        big=P(tmp)/'mark.png'
        big.write_bytes(images[size])
        for _,n in entries:
            if n in images:continue
            small=P(tmp)/f'{n}.png'
            subprocess.run(['sips','-Z',str(n),big,'--out',small],check=True,stdout=subprocess.DEVNULL)
            images[n]=small.read_bytes()
            if struct.unpack('>II',images[n][16:24])!=(n,n):raise ValueError('Invalid icon size')
    data=b''.join(code.encode()+struct.pack('>I',8+len(images[n]))+images[n] for code,n in entries)
    dest.write_bytes(b'icns'+struct.pack('>I',8+len(data))+data)

def appfiles(resources):
    (resources/'default_app.asar').unlink(missing_ok=True)
    app=resources/'app';app.mkdir()
    for file in ('main.cjs','preload.cjs'):shutil.copy2(file,app)
    for folder in ('ui','src','node_modules/sax'):
        shutil.copytree(folder,app/folder,ignore=shutil.ignore_patterns('.*','*.als','*.flp','*.logicx'))
    (app/'package.json').write_text(json.dumps({k:v for k,v in pkg.items() if k not in ('scripts','devDependencies')}))
    shutil.copy2('node_modules/sax/LICENSE.md',resources/'LICENSE-sax.md')
    for file in ('README.md','NOTICES.md'):
        if P(file).exists():shutil.copy2(file,resources)
def mac(target,tmp):
    # Electron's ZIP uses 1980 timestamps. Restoring them also backdates the
    # bundle's creation date in Finder, which touching the app later won't fix.
    call('unzip','-oq','-DD',runtime(target),'-d',tmp)
    app=tmp/'Setscope.app'; (tmp/'Electron.app').rename(app)
    contents=app/'Contents';resources=contents/'Resources'
    appfiles(resources)
    for f in ('LICENSE','LICENSES.chromium.html'):shutil.copy2(tmp/f,resources/f)
    (resources/'electron.icns').unlink(missing_ok=True)
    icon(resources/'Setscope.icns')
    (contents/'MacOS/Electron').rename(contents/'MacOS/Setscope')
    p=contents/'Info.plist';meta=plistlib.loads(p.read_bytes())
    meta.update(CFBundleIconFile='Setscope.icns',CFBundleExecutable='Setscope',CFBundleDisplayName='Setscope',CFBundleName='Setscope',
      CFBundleIdentifier='studio.setscope.desktop',CFBundleShortVersionString=pkg['version'],CFBundleVersion=pkg['version'],
      LSApplicationCategoryType='public.app-category.music')
    for k in list(meta):
        if k.endswith('UsageDescription') or k=='ElectronAsarIntegrity':meta.pop(k)
    p.write_bytes(plistlib.dumps(meta))
    call('codesign','--force','--deep','--sign','-','--timestamp=none',app)
    call('codesign','--verify','--deep','--strict',app)
    flavor='AppleSilicon' if 'arm64' in target else 'Intel'
    output=tmp/('Setscope-macOS-'+flavor+'.zip')
    call('ditto','-c','-k','--keepParent','--norsrc',app,output)
    return output
def windows(target,tmp):
    folder=tmp/'Setscope';folder.mkdir()
    with zipfile.ZipFile(runtime(target)) as z:z.extractall(folder)
    exe=folder/'Setscope.exe'
    sizes=[16,32,48,64,128,256]
    images=[png(size) for size in sizes]
    ico=tmp/'Setscope.ico'; pos=6+16*len(sizes)
    entries=bytearray(struct.pack('<HHH',0,1,len(sizes)))
    for size,b in zip(sizes,images):
        entries.extend(struct.pack('<BBBBHHII',size%256,size%256,0,0,1,32,len(b),pos))
        pos+=len(b)
    ico.write_bytes(entries+b''.join(images))
    call('node','scripts/windows.cjs',folder/'electron.exe',ico,exe)
    (folder/'electron.exe').unlink()
    appfiles(folder/'resources')
    output=tmp/'Setscope-Windows-x64.zip'
    with zipfile.ZipFile(output,'w',zipfile.ZIP_DEFLATED,compresslevel=5) as z:
        for f in folder.rglob('*'):
            if f.is_file():z.write(f,f.relative_to(tmp))
    return output
def source(target,tmp):
    output=tmp/'Setscope-Source.zip'
    files=[P(f) for f in ('README.md','NOTICES.md','main.cjs','preload.cjs','package.json','.gitignore')]
    for folder in ('src','ui','scripts','test'):
        files.extend(sorted(f for f in P(folder).iterdir() if f.suffix in ('.cjs','.mjs','.html','.css','.py','.svg')))
    with zipfile.ZipFile(output,'w',zipfile.ZIP_DEFLATED) as z:
        for f in files:
            if f.is_symlink() or not f.is_file():raise ValueError(f'Unexpected source path {f}')
            z.write(f,f)
    return output
def build(target):
    builders={'darwin-arm64':mac,'darwin-x64':mac,'win32-x64':windows,'source':source}
    if target not in builders:raise ValueError('Unsupported target')
    with tempfile.TemporaryDirectory(prefix='setscope-',dir=dist) as name:
        tmp=P(name)
        dest=builders[target](target,tmp)
        with zipfile.ZipFile(dest) as z:
            if target.startswith('darwin-') and z.getinfo('Setscope.app/').date_time[0]==1980:
                raise ValueError('Mac app inherited the runtime archive timestamp')
            if any(p.lower().endswith(('.als','.flp','.logicx','.sqlite','.wav','.aif','.aiff')) for p in z.namelist()):
                raise ValueError('Unexpected project, audio or catalog data')
            if z.testzip() is not None:raise ValueError('Archive integrity check failed')
            prefix={'source':'','win32-x64':'Setscope/resources/app/'}.get(target,'Setscope.app/Contents/Resources/app/')
            for f in [P('main.cjs'),P('preload.cjs'),*P('ui').glob('*.*'),*P('src').glob('*.*js')]:
                if f.name.startswith('.') or not f.is_file():continue
                if z.read(prefix+f.as_posix())!=f.read_bytes():raise ValueError(f'Stale application file {f}')
        # Publish only after verifying the staged archive. Keep the prior app available.
        if target=='darwin-arm64':
            local=dist/'Setscope.app'
            if local.exists():
                previous=dist/('Setscope-previous-'+tmp.name.split('-',1)[1]+'.app')
                local.rename(previous)
                try:(tmp/'Setscope.app').rename(local)
                except OSError:
                    previous.rename(local)
                    raise
            else:(tmp/'Setscope.app').rename(local)
        dest=dest.replace(dist/dest.name)
        print(dest,hashlib.sha256(dest.read_bytes()).hexdigest(),flush=True)
if __name__=='__main__':
    for target in sys.argv[1:] or ['darwin-arm64','darwin-x64','win32-x64','source']:build(target)

