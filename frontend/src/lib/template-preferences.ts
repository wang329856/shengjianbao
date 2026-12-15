export type TemplateChoice={id:string;name:string;description:string;reference?:boolean;attachment?:boolean};

export function templatePreferences():{preferred:string;recent:string[]} {
  try {
    const preferred=localStorage.getItem('default-summary-template')??'auto';
    const recent=JSON.parse(localStorage.getItem('recent-summary-templates')??'[]');
    return {preferred,recent:Array.isArray(recent)?recent.filter(item=>typeof item==='string'):[]};
  } catch {return {preferred:'auto',recent:[]};}
}

export function rememberTemplate(id:string) {
  if (id==='auto') return;
  try {
    const {recent}=templatePreferences();
    localStorage.setItem('recent-summary-templates',JSON.stringify([id,...recent.filter(item=>item!==id)].slice(0,10)));
  } catch {return;}
}

export function selectTemplate(items:TemplateChoice[],manual?:string,topic?:string,preferred='auto') {
  return [manual,topic,preferred].find(id=>id && (id==='auto'||items.some(item=>item.id===id)))??'auto';
}
