import { invoke } from '@tauri-apps/api/core';
import { blankReview, type ReviewBook } from '@/lib/meeting-review';
import { indexedDBService } from './indexedDBService';

let recording: { id:string; book:ReviewBook } | undefined;
let writes:Promise<unknown> = Promise.resolve();
let checkpoint:ReturnType<typeof setTimeout>|undefined;

function scheduleCheckpoint() {
  if (typeof indexedDB==='undefined' || checkpoint) return;
  checkpoint=setTimeout(()=>{
    checkpoint=undefined;
    if(recording) void indexedDBService.checkpointReview(recording.id,recording.book).catch(()=>console.warn('校对恢复副本保存失败'));
  },1500);
}

export function beginReview(id:string,words:string,excluded:string[],submitted:string[]) {
  recording={id,book:{...blankReview(),words,excluded,submitted}};
  scheduleCheckpoint();
}

export async function readReview(id:string, live:boolean):Promise<ReviewBook> {
  if (live) return recording?.id===id ? recording.book : blankReview();
  await writes;
  const content = await invoke<string|null>('meeting_review',{meetingId:id});
  if (!content) return blankReview();
  const book = JSON.parse(content);
  if (!Array.isArray(book?.rows) || !Array.isArray(book.notes) || typeof book.words!=='string') throw Error('校对记录格式错误');
  return book;
}

export function saveReview(id:string, live:boolean, book:ReviewBook) {
  if (live) {
    recording = {id,book};
    scheduleCheckpoint();
    return Promise.resolve();
  }
  const content = book.rows.length || book.words || book.notes.length || book.excluded?.length || book.submitted?.length || book.learned?.length || book.candidates?.length ? JSON.stringify(book) : '';
  const next = writes.then(()=>invoke('meeting_review',{meetingId:id,content}));
  writes=next.catch(()=>undefined);
  return next;
}

export async function finishReview(session:string|null, meetingId:string) {
  if (!recording || recording.id!==session) return;
  const snapshot=recording;
  recording=undefined;
  await saveReview(meetingId,false,snapshot.book);
}
