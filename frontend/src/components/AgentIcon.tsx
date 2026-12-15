import { useEffect, useState } from 'react';
import { Terminal } from 'lucide-react';
import { toast } from 'sonner';

const badges: Record<string, [string, string]> = {
  agy: ['AG', 'bg-indigo-700 text-white'],
  gemini: ['GM', 'bg-cyan-800 text-white'],
  claude: ['CC', 'bg-orange-100 text-orange-900'],
  codex: ['CX', 'bg-slate-800 text-white'],
  'deepseek-harness': ['DS', 'bg-blue-600 text-white'],
  'lm-studio': ['LM', 'bg-violet-600 text-white'],
  jan: ['J', 'bg-teal-700 text-white'],
};

export function AgentIcon({ id, override }: { id: string; override?: string }) {
  const source = override;
  const badge = badges[id];
  if (source) return <img className="h-6 w-6 shrink-0 object-contain" src={source} alt="" />;
  if (!badge) return <Terminal className="h-6 w-6 shrink-0 text-primary" aria-hidden="true"/>;
  return <span aria-hidden="true" className={`grid h-6 w-6 shrink-0 place-items-center rounded-lg text-[11px] font-bold ${badge[1]}`}>{badge[0]}</span>;
}

const prefix = 'shengjian.agentIcon.';
export function useAgentIcons() {
  const [icons, setIcons] = useState<Record<string, string>>({});
  useEffect(() => {
    const saved: Record<string, string> = {};
    for (const id of [...Object.keys(badges), 'custom']) {
      const image = localStorage.getItem(prefix + id);
      if (image?.startsWith('data:image/png;base64,')) saved[id] = image;
    }
    setIcons(saved);
  }, []);

  async function changeIcon(id: string, file?: File) {
    try {
      let image = '';
      if (file) {
        if (!['image/png','image/jpeg','image/webp'].includes(file.type) || file.size > 2 * 1024 * 1024) {
          toast.error('请选择不超过 2 MB 的 PNG、JPEG 或 WebP 图片');
          return;
        }
        const bitmap = await createImageBitmap(file);
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = 96;
        const scale = 96 / Math.max(bitmap.width, bitmap.height);
        const width = bitmap.width * scale;
        const height = bitmap.height * scale;
        canvas.getContext('2d')!.drawImage(bitmap, (96-width)/2, (96-height)/2, width, height);
        bitmap.close();
        image = canvas.toDataURL();
        localStorage.setItem(prefix + id, image);
      } else {
        localStorage.removeItem(prefix + id);
      }
      setIcons(current => ({ ...current, [id]: image }));
    } catch {
      toast.error('图片无法读取或保存，已保留原图标');
    }
  }
  return { icons, changeIcon };
}
