// Nori owned Chromium window capture, Windows 10 1903+.
// No desktop/monitor capture or global mouse/keyboard injection.
#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <windows.h>
#include <dwmapi.h>
#include <d3d11.h>
#include <dxgi1_2.h>
#include <wincodec.h>
#include <UIAutomation.h>
#include <oleauto.h>
#include <windows.graphics.capture.interop.h>
#include <windows.graphics.directx.direct3d11.interop.h>
#include <winrt/base.h>
#include <winrt/Windows.Foundation.h>
#include <winrt/Windows.Graphics.h>
#include <winrt/Windows.Graphics.Capture.h>
#include <winrt/Windows.Graphics.DirectX.h>
#include <winrt/Windows.Graphics.DirectX.Direct3D11.h>
#include <io.h>
#include <fcntl.h>
#include <algorithm>
#include <chrono>
#include <cstdio>
#include <cstring>
#include <iostream>
#include <sstream>
#include <stdexcept>
#include <string>
#include <vector>
namespace wc=winrt::Windows::Graphics::Capture;
namespace dx=winrt::Windows::Graphics::DirectX;
namespace d3=winrt::Windows::Graphics::DirectX::Direct3D11;
using winrt::check_hresult;using winrt::com_ptr;
struct Handle{HANDLE value;explicit Handle(HANDLE h=nullptr):value(h){}~Handle(){if(value&&value!=INVALID_HANDLE_VALUE)CloseHandle(value);}Handle(const Handle&)=delete;Handle& operator=(const Handle&)=delete;};
uint64_t number(const char* s){std::string v=s;size_t n=0;auto x=std::stoull(v,&n,10);if(n!=v.size())throw std::runtime_error("Invalid number");return x;}
uint64_t ft(FILETIME t){ULARGE_INTEGER x;x.LowPart=t.dwLowDateTime;x.HighPart=t.dwHighDateTime;return x.QuadPart;}
uint64_t created(HANDLE h){FILETIME c,e,k,u;if(!GetProcessTimes(h,&c,&e,&k,&u))throw std::runtime_error("Process identity unavailable");return ft(c);}
bool chromeWindow(HWND h,DWORD pid){DWORD actual=0;GetWindowThreadProcessId(h,&actual);wchar_t cls[128]={};GetClassNameW(h,cls,128);return IsWindow(h)&&actual==pid&&wcscmp(cls,L"Chrome_WidgetWin_1")==0&&GetAncestor(h,GA_ROOT)==h;}
struct Lookup{DWORD pid;HWND result=nullptr;unsigned count=0;};
BOOL CALLBACK findWindow(HWND h,LPARAM l){auto* s=reinterpret_cast<Lookup*>(l);if(chromeWindow(h,s->pid)&&IsWindowVisible(h)){s->result=h;s->count++;}return TRUE;}
bool documentBounds(IUIAutomation* u,IUIAutomationElement* root,RECT windowBounds,RECT& selected){
 VARIANT v;VariantInit(&v);v.vt=VT_I4;v.lVal=UIA_DocumentControlTypeId;com_ptr<IUIAutomationCondition> cond;check_hresult(u->CreatePropertyCondition(UIA_ControlTypePropertyId,v,cond.put()));
 com_ptr<IUIAutomationElementArray> all;check_hresult(root->FindAll(TreeScope_Descendants,cond.get(),all.put()));int n=0;check_hresult(all->get_Length(&n));int64_t best=0;
 for(int i=0;i<n&&i<150;i++){com_ptr<IUIAutomationElement> e;if(FAILED(all->GetElement(i,e.put()))||!e)continue;RECT r{};BOOL hidden=FALSE;if(FAILED(e->get_CurrentBoundingRectangle(&r))||FAILED(e->get_CurrentIsOffscreen(&hidden))||hidden)continue;
 if(r.left<windowBounds.left||r.right>windowBounds.right||r.top<windowBounds.top||r.bottom>windowBounds.bottom||r.right-r.left<100||r.bottom-r.top<100)continue;
 int64_t area=static_cast<int64_t>(r.right-r.left)*(r.bottom-r.top);if(area>best){best=area;selected=r;}}
 return best>0;
}
com_ptr<IUIAutomationElement> addressElement(HWND h,RECT windowBounds,RECT* result=nullptr){
 com_ptr<IUIAutomation> u;check_hresult(CoCreateInstance(CLSID_CUIAutomation,nullptr,CLSCTX_INPROC_SERVER,__uuidof(IUIAutomation),u.put_void()));com_ptr<IUIAutomationElement> root;check_hresult(u->ElementFromHandle(h,root.put()));RECT doc{};bool hasDoc=documentBounds(u.get(),root.get(),windowBounds,doc);
 VARIANT v;VariantInit(&v);v.vt=VT_I4;v.lVal=UIA_EditControlTypeId;com_ptr<IUIAutomationCondition> cond;check_hresult(u->CreatePropertyCondition(UIA_ControlTypePropertyId,v,cond.put()));
 com_ptr<IUIAutomationElementArray> all;check_hresult(root->FindAll(TreeScope_Descendants,cond.get(),all.put()));int length=0;check_hresult(all->get_Length(&length));com_ptr<IUIAutomationElement> best;RECT selected{};
 for(int i=0;i<length&&i<100;i++){com_ptr<IUIAutomationElement> e;if(FAILED(all->GetElement(i,e.put()))||!e)continue;RECT r{};BOOL hidden=FALSE;if(FAILED(e->get_CurrentBoundingRectangle(&r))||FAILED(e->get_CurrentIsOffscreen(&hidden))||hidden)continue;
 if(r.left<windowBounds.left||r.right>windowBounds.right||r.top<windowBounds.top||r.bottom>windowBounds.top+150||r.right-r.left<100||r.bottom-r.top<8)continue;
 // An address edit must be outside the web document. On blank/new-tab
 // documents with no measurable content, require the Chromium-native name/id.
 if(hasDoc){if(r.bottom>doc.top)continue;}
 else{BSTR name=nullptr,aid=nullptr;e->get_CurrentName(&name);e->get_CurrentAutomationId(&aid);std::wstring n=name?name:L"",a=aid?aid:L"";if(name)SysFreeString(name);if(aid)SysFreeString(aid);if(n!=L"Address and search bar"&&a.find(L"omnibox")==std::wstring::npos)continue;}
 if(!best||r.top<selected.top||(r.top==selected.top&&r.right-r.left>selected.right-selected.left)){best=e;selected=r;}
 }
 if(best&&result)*result=selected;return best;
}
std::string jsonString(std::wstring const& value){int n=WideCharToMultiByte(CP_UTF8,0,value.data(),static_cast<int>(value.size()),nullptr,0,nullptr,nullptr);std::string utf8(n,'\0');if(n)WideCharToMultiByte(CP_UTF8,0,value.data(),static_cast<int>(value.size()),utf8.data(),n,nullptr,nullptr);std::string out="\"";for(unsigned char c:utf8){if(c=='"'||c=='\\'){out+='\\';out+=static_cast<char>(c);}else if(c<32){char temp[7];sprintf_s(temp,"\\u%04x",static_cast<unsigned>(c));out+=temp;}else out+=static_cast<char>(c);}out+='"';return out;}
std::wstring selectedTabTitle(HWND h,RECT bounds){
 com_ptr<IUIAutomation> u;check_hresult(CoCreateInstance(CLSID_CUIAutomation,nullptr,CLSCTX_INPROC_SERVER,__uuidof(IUIAutomation),u.put_void()));com_ptr<IUIAutomationElement> root;check_hresult(u->ElementFromHandle(h,root.put()));VARIANT v;VariantInit(&v);v.vt=VT_I4;v.lVal=UIA_TabItemControlTypeId;com_ptr<IUIAutomationCondition> cond;check_hresult(u->CreatePropertyCondition(UIA_ControlTypePropertyId,v,cond.put()));com_ptr<IUIAutomationElementArray> all;check_hresult(root->FindAll(TreeScope_Descendants,cond.get(),all.put()));int n=0;check_hresult(all->get_Length(&n));std::wstring title;int selected=0;
 for(int i=0;i<n&&i<100;i++){com_ptr<IUIAutomationElement> e;if(FAILED(all->GetElement(i,e.put()))||!e)continue;RECT r{};if(FAILED(e->get_CurrentBoundingRectangle(&r))||r.top<bounds.top||r.bottom>bounds.top+80||r.left<bounds.left||r.right>bounds.right)continue;
 com_ptr<IUIAutomationSelectionItemPattern> pattern;if(FAILED(e->GetCurrentPatternAs(UIA_SelectionItemPatternId,__uuidof(IUIAutomationSelectionItemPattern),pattern.put_void()))||!pattern)continue;BOOL yes=FALSE;if(FAILED(pattern->get_CurrentIsSelected(&yes))||!yes)continue;BSTR text=nullptr;if(SUCCEEDED(e->get_CurrentName(&text))&&text){title.assign(text,SysStringLen(text));SysFreeString(text);selected++;}}
 return selected==1?title:L"";
}
std::wstring fromHex(std::string const& hex){if(hex.empty()||hex.size()%4||hex.size()>16000)throw std::runtime_error("Invalid UTF16 input");std::wstring value;for(size_t i=0;i<hex.size();i+=4){auto c=hex.substr(i,4);if(c.find_first_not_of("0123456789abcdefABCDEF")!=std::string::npos)throw std::runtime_error("Invalid UTF16 hex");value.push_back(static_cast<wchar_t>(std::stoul(c,nullptr,16)));}return value;}
struct Identity{
 DWORD pid;Handle proc;uint64_t birth;HWND window;
 Identity(DWORD p,HWND h=nullptr,uint64_t b=0,bool requireBirth=false):pid(p),proc(OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION|SYNCHRONIZE,FALSE,p)),birth(0),window(h){
 if(!proc.value)throw std::runtime_error("Cannot open selected browser process");
 wchar_t exe[32768];DWORD len=32768;if(!QueryFullProcessImageNameW(proc.value,0,exe,&len))throw std::runtime_error("Browser executable unknown");std::wstring name(exe,len);auto pos=name.find_last_of(L"\\/");auto leaf=name.substr(pos==std::wstring::npos?0:pos+1);if(_wcsicmp(leaf.c_str(),L"chrome.exe")&&_wcsicmp(leaf.c_str(),L"chromium.exe"))throw std::runtime_error("Not Chromium browser process");
 birth=created(proc.value);if(requireBirth&&(b==0||birth!=b))throw std::runtime_error("Stale browser process identity");
 if(!window){Lookup s{p};EnumWindows(findWindow,reinterpret_cast<LPARAM>(&s));if(s.count!=1)throw std::runtime_error("Exactly one visible owned Chromium window required");window=s.result;}verify();}
 void verify()const{if(WaitForSingleObject(proc.value,0)!=WAIT_TIMEOUT||!chromeWindow(window,pid))throw std::runtime_error("Browser window identity no longer live");}
 RECT bounds()const{verify();if(IsIconic(window))throw std::runtime_error("Browser window minimized; restore it to view");RECT r{};if(FAILED(DwmGetWindowAttribute(window,DWMWA_EXTENDED_FRAME_BOUNDS,&r,sizeof(r)))&&!GetWindowRect(window,&r))throw std::runtime_error("Window bounds unavailable");if(r.right<=r.left||r.bottom<=r.top)throw std::runtime_error("Invalid browser window bounds");return r;}
 void probe()const{
 RECT r=bounds(),doc{};bool document=false;try{com_ptr<IUIAutomation> u;check_hresult(CoCreateInstance(CLSID_CUIAutomation,nullptr,CLSCTX_INPROC_SERVER,__uuidof(IUIAutomation),u.put_void()));com_ptr<IUIAutomationElement> e;check_hresult(u->ElementFromHandle(window,e.put()));document=documentBounds(u.get(),e.get(),r,doc);}catch(...){}
 std::cout<<"{\"pid\":"<<pid<<",\"hwnd\":\""<<reinterpret_cast<uintptr_t>(window)<<"\",\"created\":\""<<birth<<"\",\"x\":"<<r.left<<",\"y\":"<<r.top<<",\"width\":"<<(r.right-r.left)<<",\"height\":"<<(r.bottom-r.top);
 if(document)std::cout<<",\"document\":{\"x\":"<<doc.left<<",\"y\":"<<doc.top<<",\"width\":"<<(doc.right-doc.left)<<",\"height\":"<<(doc.bottom-doc.top)<<"}";
 try{RECT a{};if(addressElement(window,r,&a))std::cout<<",\"address\":{\"x\":"<<a.left<<",\"y\":"<<a.top<<",\"width\":"<<(a.right-a.left)<<",\"height\":"<<(a.bottom-a.top)<<"}";}catch(...){}try{auto title=selectedTabTitle(window,r);if(!title.empty())std::cout<<",\"selectedTitle\":"<<jsonString(title);}catch(...){}std::cout<<"}\n";
 }
};
uint64_t unixMs(){FILETIME t;GetSystemTimePreciseAsFileTime(&t);return(ft(t)-116444736000000000ULL)/10000;}
uint64_t frameUnixMs(wc::Direct3D11CaptureFrame const& frame){LARGE_INTEGER now{},freq{};QueryPerformanceCounter(&now);QueryPerformanceFrequency(&freq);auto stamp=frame.SystemRelativeTime().count()/10000.0L;auto qpc=static_cast<long double>(now.QuadPart)*1000.0L/freq.QuadPart;return unixMs()-static_cast<uint64_t>(std::clamp(qpc-stamp,0.0L,3600000.0L));}
#pragma pack(push,1)
struct Header{char magic[4]={'N','W','F','1'};uint32_t length,width,height;int32_t x,y;uint64_t timestamp;};
#pragma pack(pop)
static_assert(sizeof(Header)==32);
std::vector<uint8_t> encodeJpeg(IWICImagingFactory* f,UINT w,UINT h,UINT stride,BYTE* pixels){
 com_ptr<IWICBitmap> bitmap;check_hresult(f->CreateBitmapFromMemory(w,h,GUID_WICPixelFormat32bppBGRA,stride,stride*h,pixels,bitmap.put()));
 com_ptr<IWICFormatConverter> conv;check_hresult(f->CreateFormatConverter(conv.put()));check_hresult(conv->Initialize(bitmap.get(),GUID_WICPixelFormat24bppBGR,WICBitmapDitherTypeNone,nullptr,0,WICBitmapPaletteTypeCustom));
 com_ptr<IStream> stream;check_hresult(CreateStreamOnHGlobal(nullptr,TRUE,stream.put()));
 com_ptr<IWICBitmapEncoder> enc;check_hresult(f->CreateEncoder(GUID_ContainerFormatJpeg,nullptr,enc.put()));check_hresult(enc->Initialize(stream.get(),WICBitmapEncoderNoCache));
 com_ptr<IWICBitmapFrameEncode> out;com_ptr<IPropertyBag2> props;check_hresult(enc->CreateNewFrame(out.put(),props.put()));if(props){PROPBAG2 p{};p.pstrName=const_cast<LPOLESTR>(L"ImageQuality");VARIANT v;VariantInit(&v);v.vt=VT_R4;v.fltVal=0.82f;props->Write(1,&p,&v);}
 check_hresult(out->Initialize(props.get()));check_hresult(out->SetSize(w,h));WICPixelFormatGUID format=GUID_WICPixelFormat24bppBGR;check_hresult(out->SetPixelFormat(&format));check_hresult(out->WriteSource(conv.get(),nullptr));check_hresult(out->Commit());check_hresult(enc->Commit());
 STATSTG stat{};check_hresult(stream->Stat(&stat,STATFLAG_NONAME));if(!stat.cbSize.QuadPart||stat.cbSize.QuadPart>4000000)throw std::runtime_error("Encoded frame too large");
 LARGE_INTEGER zero{};check_hresult(stream->Seek(zero,STREAM_SEEK_SET,nullptr));std::vector<uint8_t> data(static_cast<size_t>(stat.cbSize.QuadPart));ULONG got;check_hresult(stream->Read(data.data(),static_cast<ULONG>(data.size()),&got));if(got!=data.size())throw std::runtime_error("Incomplete encoded frame");return data;
}
void capture(Identity& id,unsigned fps){
 if(fps<1||fps>30)throw std::runtime_error("FPS must be 1..30");if(!wc::GraphicsCaptureSession::IsSupported())throw std::runtime_error("Windows Graphics Capture unavailable");
 com_ptr<ID3D11Device> gpu;com_ptr<ID3D11DeviceContext> ctx;D3D_FEATURE_LEVEL feature;
 auto hr=D3D11CreateDevice(nullptr,D3D_DRIVER_TYPE_HARDWARE,nullptr,D3D11_CREATE_DEVICE_BGRA_SUPPORT,nullptr,0,D3D11_SDK_VERSION,gpu.put(),&feature,ctx.put());
 if(FAILED(hr))check_hresult(D3D11CreateDevice(nullptr,D3D_DRIVER_TYPE_WARP,nullptr,D3D11_CREATE_DEVICE_BGRA_SUPPORT,nullptr,0,D3D11_SDK_VERSION,gpu.put(),&feature,ctx.put()));
 auto dxgi=gpu.as<IDXGIDevice>();com_ptr<::IInspectable> inspectable;check_hresult(CreateDirect3D11DeviceFromDXGIDevice(dxgi.get(),inspectable.put()));auto device=inspectable.as<d3::IDirect3DDevice>();
 auto interop=winrt::get_activation_factory<wc::GraphicsCaptureItem,IGraphicsCaptureItemInterop>();wc::GraphicsCaptureItem item{nullptr};check_hresult(interop->CreateForWindow(id.window,winrt::guid_of<wc::IGraphicsCaptureItem>(),winrt::put_abi(item)));
 auto size=item.Size();if(size.Width<=0||size.Height<=0||size.Width>4096||size.Height>2160)throw std::runtime_error("Unsupported capture dimensions");
 auto pool=wc::Direct3D11CaptureFramePool::CreateFreeThreaded(device,dx::DirectXPixelFormat::B8G8R8A8UIntNormalized,2,size);auto session=pool.CreateCaptureSession(item);session.IsCursorCaptureEnabled(false);if(session.IsCursorCaptureEnabled())throw std::runtime_error("Cannot disable host cursor in native stream");
 Handle event(CreateEventW(nullptr,FALSE,FALSE,nullptr));if(!event.value)throw std::runtime_error("Capture event unavailable");
 auto token=pool.FrameArrived([h=event.value](auto const&,auto const&){SetEvent(h);});auto closed=item.Closed([h=event.value](auto const&,auto const&){SetEvent(h);});
 com_ptr<IWICImagingFactory> wic;check_hresult(CoCreateInstance(CLSID_WICImagingFactory,nullptr,CLSCTX_INPROC_SERVER,__uuidof(IWICImagingFactory),wic.put_void()));
 _setmode(_fileno(stdout),_O_BINARY);session.StartCapture();auto next=std::chrono::steady_clock::now();HANDLE waits[]={id.proc.value,event.value};
 try{while(true){
 DWORD w=WaitForMultipleObjects(2,waits,FALSE,1000);if(w==WAIT_OBJECT_0)break;if(w==WAIT_FAILED)throw std::runtime_error("Capture wait failed");if(!IsWindow(id.window))break;id.verify();if(IsIconic(id.window))throw std::runtime_error("Browser window minimized; restore it to view");
 auto frame=pool.TryGetNextFrame();if(!frame)continue;auto content=frame.ContentSize();if(content.Width<=0||content.Height<=0||content.Width>4096||content.Height>2160)throw std::runtime_error("Unsupported frame size");
 if(content.Width!=size.Width||content.Height!=size.Height){frame.Close();size=content;pool.Recreate(device,dx::DirectXPixelFormat::B8G8R8A8UIntNormalized,2,size);continue;}
 auto now=std::chrono::steady_clock::now();if(now<next){frame.Close();continue;}next=now+std::chrono::microseconds(1000000/fps);
 auto when=frameUnixMs(frame);auto rect=id.bounds();auto access=frame.Surface().as<::Windows::Graphics::DirectX::Direct3D11::IDirect3DDxgiInterfaceAccess>();com_ptr<ID3D11Texture2D> texture;check_hresult(access->GetInterface(__uuidof(ID3D11Texture2D),texture.put_void()));
 D3D11_TEXTURE2D_DESC desc{};texture->GetDesc(&desc);desc.Width=content.Width;desc.Height=content.Height;desc.MipLevels=1;desc.ArraySize=1;desc.BindFlags=0;desc.MiscFlags=0;desc.Usage=D3D11_USAGE_STAGING;desc.CPUAccessFlags=D3D11_CPU_ACCESS_READ;
 com_ptr<ID3D11Texture2D> staging;check_hresult(gpu->CreateTexture2D(&desc,nullptr,staging.put()));D3D11_BOX box{0,0,0,static_cast<UINT>(content.Width),static_cast<UINT>(content.Height),1};ctx->CopySubresourceRegion(staging.get(),0,0,0,0,texture.get(),0,&box);D3D11_MAPPED_SUBRESOURCE mapped{};check_hresult(ctx->Map(staging.get(),0,D3D11_MAP_READ,0,&mapped));
 std::vector<uint8_t> jpg;try{jpg=encodeJpeg(wic.get(),content.Width,content.Height,mapped.RowPitch,static_cast<BYTE*>(mapped.pData));}catch(...){ctx->Unmap(staging.get(),0);throw;}ctx->Unmap(staging.get(),0);frame.Close();
 id.verify();auto actual=id.bounds();if(actual.left!=rect.left||actual.top!=rect.top||actual.right!=rect.right||actual.bottom!=rect.bottom)continue;
 Header head;head.length=static_cast<uint32_t>(jpg.size());head.width=content.Width;head.height=content.Height;head.x=rect.left;head.y=rect.top;head.timestamp=when;
 if(fwrite(&head,1,sizeof head,stdout)!=sizeof head||fwrite(jpg.data(),1,jpg.size(),stdout)!=jpg.size()||fflush(stdout)!=0)break;
 }}catch(...){pool.FrameArrived(token);item.Closed(closed);session.Close();pool.Close();throw;}
 pool.FrameArrived(token);item.Closed(closed);session.Close();pool.Close();
}
void post(Identity& id,UINT m,WPARAM w,LPARAM l){id.verify();if(!PostMessageW(id.window,m,w,l))throw std::runtime_error("Target window rejected native input");}
POINT point(Identity& id,int x,int y){auto r=id.bounds();if(x<r.left||x>=r.right||y<r.top||y>=r.bottom)throw std::runtime_error("Pointer outside owned window");POINT p{x,y};if(!ScreenToClient(id.window,&p))throw std::runtime_error("Native point conversion failed");return p;}
LPARAM pp(POINT p){return MAKELPARAM(static_cast<short>(p.x),static_cast<short>(p.y));}
void keyboard(Identity& id,UINT vk,bool down){auto scan=MapVirtualKeyW(vk,MAPVK_VK_TO_VSC);post(id,down?WM_KEYDOWN:WM_KEYUP,vk,static_cast<LPARAM>(1|(scan<<16)|(down?0:0xc0000000)));}
UINT keycode(std::string const& k){if(k=="Enter")return VK_RETURN;if(k=="Tab")return VK_TAB;if(k=="Escape")return VK_ESCAPE;if(k=="Backspace")return VK_BACK;if(k=="Delete")return VK_DELETE;if(k=="ArrowLeft")return VK_LEFT;if(k=="ArrowRight")return VK_RIGHT;if(k=="ArrowUp")return VK_UP;if(k=="ArrowDown")return VK_DOWN;if(k=="Home")return VK_HOME;if(k=="End")return VK_END;if(k=="PageUp")return VK_PRIOR;if(k=="PageDown")return VK_NEXT;if(k=="Space")return VK_SPACE;if(k=="a"||k=="z"||k=="y"||k=="l")return static_cast<UINT>(toupper(k[0]));throw std::runtime_error("Unsupported key");}
void input(Identity& id){
 std::string line;if(!std::getline(std::cin,line)||line.size()>18000)throw std::runtime_error("Invalid native input record");std::istringstream s(line);std::string op;s>>op;if(op=="checked"){int x,y,w,h;if(!(s>>x>>y>>w>>h>>op))throw std::runtime_error("Invalid observed native bounds");auto r=id.bounds();if(r.left!=x||r.top!=y||r.right-r.left!=w||r.bottom-r.top!=h)throw std::runtime_error("Browser window bounds changed; wait for a new frame");}
 if(op=="click"||op=="move"||op=="down"||op=="up"||op=="rightclick"){int x,y,n=1;if(!(s>>x>>y))throw std::runtime_error("Invalid pointer");auto lp=pp(point(id,x,y));if(op=="click"){if(s>>n){if(n!=1&&n!=2)throw std::runtime_error("Invalid click count");}post(id,WM_MOUSEMOVE,0,lp);post(id,WM_LBUTTONDOWN,MK_LBUTTON,lp);post(id,WM_LBUTTONUP,0,lp);if(n==2){post(id,WM_LBUTTONDBLCLK,MK_LBUTTON,lp);post(id,WM_LBUTTONUP,0,lp);}}else if(op=="move"){if(s>>n){if(n!=0&&n!=1)throw std::runtime_error("Invalid pointer flags");}post(id,WM_MOUSEMOVE,n?MK_LBUTTON:0,lp);}else if(op=="down")post(id,WM_LBUTTONDOWN,MK_LBUTTON,lp);else if(op=="up")post(id,WM_LBUTTONUP,0,lp);else{post(id,WM_RBUTTONDOWN,MK_RBUTTON,lp);post(id,WM_RBUTTONUP,0,lp);}}
 else if(op=="wheel"){int x,y,dx,dy;if(!(s>>x>>y>>dx>>dy)||abs(dx)>1200||abs(dy)>1200)throw std::runtime_error("Invalid wheel");point(id,x,y);if(dy)post(id,WM_MOUSEWHEEL,MAKEWPARAM(0,static_cast<short>(-dy)),MAKELPARAM(x,y));if(dx)post(id,WM_MOUSEHWHEEL,MAKEWPARAM(0,static_cast<short>(dx)),MAKELPARAM(x,y));}
 else if(op=="address-read"||op=="address-set"||op=="address-select"){
   auto e=addressElement(id.window,id.bounds());if(!e)throw std::runtime_error("Native address control unavailable");
   if(op=="address-select"){com_ptr<IUIAutomationTextPattern> t;check_hresult(e->GetCurrentPatternAs(UIA_TextPatternId,__uuidof(IUIAutomationTextPattern),t.put_void()));if(!t)throw std::runtime_error("Native address selection unavailable");com_ptr<IUIAutomationTextRange> range;check_hresult(t->get_DocumentRange(range.put()));check_hresult(range->Select());}
   else{com_ptr<IUIAutomationValuePattern> v;check_hresult(e->GetCurrentPatternAs(UIA_ValuePatternId,__uuidof(IUIAutomationValuePattern),v.put_void()));if(!v)throw std::runtime_error("Native address value unavailable");
    if(op=="address-set"){std::string hex;s>>hex;auto val=hex.empty()?std::wstring{}:fromHex(hex);BSTR value=SysAllocStringLen(val.data(),static_cast<UINT>(val.size()));if(!value)throw std::runtime_error("Address allocation failed");auto hr=v->SetValue(value);SysFreeString(value);check_hresult(hr);}
    else{BSTR text=nullptr;check_hresult(v->get_CurrentValue(&text));std::string result;char buf[5];if(text){for(UINT i=0;i<SysStringLen(text);i++){sprintf_s(buf,"%04x",static_cast<unsigned>(text[i]));result+=buf;}SysFreeString(text);}std::cout<<"VALUE "<<result<<"\n";return;}
   }
 }
 else if(op=="text"){std::string hex;s>>hex;if(hex.empty()||hex.size()%4||hex.size()>16000)throw std::runtime_error("Invalid UTF16 input");for(size_t i=0;i<hex.size();i+=4){auto chunk=hex.substr(i,4);if(chunk.find_first_not_of("0123456789abcdefABCDEF")!=std::string::npos)throw std::runtime_error("Invalid UTF16 hex");post(id,WM_CHAR,std::stoul(chunk,nullptr,16),1);}}
 else if(op=="key"){std::string k;s>>k;UINT modifier=0;if(k.rfind("Control+",0)==0){modifier=VK_CONTROL;k=k.substr(8);}else if(k.rfind("Shift+",0)==0){modifier=VK_SHIFT;k=k.substr(6);}auto vk=keycode(k);if(modifier)keyboard(id,modifier,true);keyboard(id,vk,true);keyboard(id,vk,false);if(modifier)keyboard(id,modifier,false);}
 else if(op=="restore"){id.verify();if(IsIconic(id.window))ShowWindowAsync(id.window,SW_RESTORE);}
 else throw std::runtime_error("Invalid native operation");std::cout<<"OK\n";
}
int main(int argc,char** argv){try{
 SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);winrt::init_apartment(winrt::apartment_type::multi_threaded);
 if(argc==2&&std::string(argv[1])=="version"){std::cout<<"NORI_BROWSER_WINDOW 1\n";return 0;}if(argc<3)throw std::runtime_error("Usage: probe PID | capture PID HWND CREATED FPS | input PID HWND CREATED");
 std::string op=argv[1];auto pid=number(argv[2]);if(!pid||pid>UINT32_MAX)throw std::runtime_error("Invalid PID");
 if(op=="probe"&&argc==3){Identity id(static_cast<DWORD>(pid));id.probe();}
 else if((op=="capture"&&argc==6)||(op=="input"&&argc==5)){auto h=reinterpret_cast<HWND>(static_cast<uintptr_t>(number(argv[3])));if(!h)throw std::runtime_error("Invalid HWND");Identity id(static_cast<DWORD>(pid),h,number(argv[4]),true);if(op=="capture")capture(id,static_cast<unsigned>(number(argv[5])));else input(id);}
 else throw std::runtime_error("Invalid native helper command");return 0;
 }catch(winrt::hresult_error const& e){std::cerr<<"NORI_WINDOW_ERROR "<<winrt::to_string(e.message())<<"\n";return 2;}catch(std::exception const& e){std::cerr<<"NORI_WINDOW_ERROR "<<e.what()<<"\n";return 2;}}
