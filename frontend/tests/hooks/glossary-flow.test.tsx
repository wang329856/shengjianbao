import { afterAll, expect, mock, test } from 'bun:test';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
const core={...await import('@tauri-apps/api/core')};
const dialog={...await import('../../src/components/ui/dialog')};
const config={...await import('../../src/contexts/ConfigContext')};
const notifications={...await import('sonner')};
const navigation={...await import('next/navigation')};
const sidebar={...await import('../../src/components/Sidebar/SidebarProvider')};
mock.module('next/navigation',()=>({...navigation,useRouter:()=>({push:mock()})}));
mock.module('../../src/components/Sidebar/SidebarProvider',()=>({...sidebar,useSidebar:()=>({setCurrentMeeting:mock()})}));
const library={topics:[{id:'one',name:'研发',words:'天枢'},{id:'two',name:'其他',words:'独立'}],links:{},global:'公司',automatic:false};
const messages:string[]=[];
const records=new Map<string,string>();
async function invoke(command:string,args:any) {
  if (command==='topic_memory') return [];
  if (command==='notebooks') {
    const change=args.change;
    if (change?.action==='Save') library.topics=library.topics.map(item=>item.id===change.topic.id?change.topic:item);
    return {...library};
  }
  if (command==='meeting_review') {
    if (args.content===undefined) return records.get(args.meetingId)??null;
    records.set(args.meetingId,args.content);
    return;
  }
  if (command==='xiaojian_chat') {
    messages.push(args.message);
    return JSON.stringify({note:'测试',rows:[{index:0,risk:'low',reason:'正常'}]});
  }
  throw Error(command);
}
mock.module('@tauri-apps/api/core',()=>({...core,invoke}));
mock.module('../../src/contexts/ConfigContext',()=>({...config,useConfig:()=>({modelConfig:{provider:'fixture',model:'demo'}})}));
const box=({children}:any)=><div>{children}</div>;
mock.module('../../src/components/ui/dialog',()=>({...dialog,Dialog:({open,children}:any)=>open?<div>{children}</div>:null,DialogContent:box,DialogTitle:box,DialogDescription:box}));
mock.module('sonner',()=>({toast:{error:mock(),success:mock(),warning:mock()}}));
const {SessionHints,startGlossary,takeHints}=await import('../../src/components/Notebooks');
const {useMeetingReview}=await import('../../src/components/MeetingReview');
const {finishReview,readReview}=await import('../../src/services/reviewStore');
const endpoint='wss://dashscope.aliyuncs.com/api-ws/v1/inference';
const originalWindow=Object.getOwnPropertyDescriptor(globalThis,'window');
let renderer:ReactTestRenderer;
let review:ReturnType<typeof useMeetingReview>;
function Live({id}:{id:string}) {
  review=useMeetingReview({id,live:true,segments:[{id:'seg_1',timestamp:1,text:'讨论排期'}],onSave:async()=>{}});
  return review.panel;
}
async function click(text:string) {
  const node=renderer.root.findAllByType('button').find(control=>control.children.includes(text))!;
  expect(node.props.disabled).not.toBe(true);
  await act(async()=>{await node.props.onClick();});
}
async function changeTopic(value:string) {
  await act(async()=>{renderer.root.findByType('select').props.onChange({target:{value}});});
}
function consent() {
  act(()=>{renderer.root.findByProps({type:'checkbox'}).props.onChange({target:{checked:true}});});
}
afterAll(()=>{
  act(()=>renderer?.unmount());
  if (originalWindow) Object.defineProperty(globalThis,'window',originalWindow);
  else Reflect.deleteProperty(globalThis,'window');
  mock.module('@tauri-apps/api/core',()=>core);
  mock.module('../../src/contexts/ConfigContext',()=>config);
  mock.module('../../src/components/ui/dialog',()=>dialog);
  mock.module('sonner',()=>notifications);
  mock.module('next/navigation',()=>navigation);
  mock.module('../../src/components/Sidebar/SidebarProvider',()=>sidebar);
});

test('会前只填一次，手改人名确认后同专题复用，其他专题不带入',async()=>{
  Object.defineProperty(globalThis,'window',{configurable:true,writable:true,value:new EventTarget()});
  await act(async()=>{renderer=create(<SessionHints endpoint={endpoint}/>);});
  await click('智能词库 ');
  await changeTopic('one');
  act(()=>{renderer.root.findByType('textarea').props.onChange({target:{value:'顾言'}});});
  consent();
  await changeTopic('two');
  expect(renderer.root.findByType('textarea').props.value).toBe('顾言');
  expect(renderer.root.findByProps({type:'checkbox'}).props.checked).toBe(false);
  await changeTopic('one');consent();
  await act(async()=>{
    expect(takeHints()).toBe('sj-v2:'+JSON.stringify([endpoint,[['顾言',5],['天枢',4],['公司',3]]]));
    startGlossary('first');renderer.update(<Live id="first"/>);
  });
  await click('实时纪要与校对');
  await act(async()=>{await review.manualSave({id:'seg_1',expectedText:'请王小明负责',text:'请王晓名负责'});});
  const candidate=()=>renderer.root.findByProps({'aria-label':'候选正确写法'});
  expect(candidate().props.value).toBe('王晓名');
  act(()=>candidate().props.onChange({target:{value:'王小明'}}));
  expect(renderer.root.findAllByType('button').find(node=>node.children.includes('本场记住'))?.props.disabled).toBe(true);
  act(()=>candidate().props.onChange({target:{value:'王晓铭'}}));
  expect(review.words).not.toContain('王晓铭');
  expect(messages).toHaveLength(0);
  await click('本场和专题记住');
  expect(renderer.root.findAllByProps({'aria-label':'候选正确写法'})).toHaveLength(0);
  await click('允许本场自动增量处理');
  expect(messages[0]).toContain('顾言');
  expect(messages[0]).toContain('"before":"王小明","after":"王晓铭"');
  await finishReview('first','stored');
  expect((await readReview('stored',false)).words).toBe('顾言');
  await act(async()=>{renderer.update(<SessionHints endpoint={endpoint}/>);});
  await click('智能词库 ');
  expect(renderer.root.findByType('textarea').props.value).toBe('');
  expect(renderer.root.findByProps({type:'checkbox'}).props.checked).toBe(false);
  consent();
  await act(async()=>{
    expect(takeHints()).toBe('sj-v2:'+JSON.stringify([endpoint,[['王晓铭',4],['天枢',4],['公司',3]]]));
    startGlossary('second');renderer.update(<Live id="second"/>);
  });
  await click('实时纪要与校对');
  await click('允许本场自动增量处理');
  expect(messages[1]).not.toContain('顾言');
  expect(messages[1]).toContain('王晓铭');
  await act(async()=>{renderer.update(<SessionHints endpoint={endpoint}/>);});
  await click('智能词库 ');await changeTopic('two');consent();
  act(()=>{expect(takeHints()).toBe('sj-v2:'+JSON.stringify([endpoint,[['独立',4],['公司',3]]]));});
});
