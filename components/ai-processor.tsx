'use client';
import { ScanFace, Pause, Play, ShieldCheck } from 'lucide-react';
import { useBackgroundAI } from './background-ai';
import { Button } from './ui/button';
export default function AIProcessor() {
  const { state, paused, enabled, pause, setEnabled, wake } = useBackgroundAI();
  return (
    <section className="panel ai-panel">
      <div className="feature-icon">
        <ScanFace size={30} />
      </div>
      <h2>Your people, organised automatically</h2>
      <p>
        Background processing runs while authorised members browse any page of SaiCloud. You can
        leave this page and keep using your cloud.
      </p>
      <div className="notice">
        <ShieldCheck size={20} />
        <span>
          Only eligible photos from your trips are processed. Upload grouping and device processing
          can be turned off in Settings.
        </span>
      </div>
      <div className="toolbar-actions">
        <Button
          onClick={() => {
            if (!enabled) void setEnabled(true);
            pause(!enabled ? false : !paused);
            wake();
          }}
        >
          {paused || !enabled ? <Play size={16} /> : <Pause size={16} />}{' '}
          {paused || !enabled ? 'Resume automatic processing' : 'Pause this browser'}
        </Button>
        <Button variant="outline" onClick={wake}>
          Check for new photos
        </Button>
      </div>
      <div className="processing-status">
        {state.phase === 'processing' && <span className="pulse" />}
        {state.message}
        <span>{state.processed} processed this session</span>
      </div>
    </section>
  );
}
