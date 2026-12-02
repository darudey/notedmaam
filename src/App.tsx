import { GoodNotesWorkspace } from './components/GoodNotesWorkspace';
import { WorkspaceErrorBoundary } from './components/WorkspaceErrorBoundary';

export default function App() {
  return (
    <WorkspaceErrorBoundary>
      <GoodNotesWorkspace />
    </WorkspaceErrorBoundary>
  );
}
