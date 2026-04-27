import React from 'react';
import { useUIStore, type ActivePage } from './stores/ui.store';
import MainLayout from './components/templates/main_layout';
import CapturePage from './components/pages/capture_page';
import RobotPage from './components/pages/robot_page';

const pageComponents: Record<ActivePage, React.FC> = {
  capture: CapturePage,
  analysis: () => (
    <div className="flex h-full items-center justify-center">
      <span className="text-xs text-msi-muted tracking-widest uppercase">Analysis — pending</span>
    </div>
  ),
  robot: RobotPage,
};

const App: React.FC = () => {
  const { activePage } = useUIStore();
  const PageComponent = pageComponents[activePage] ?? CapturePage;

  return (
    <MainLayout>
      <PageComponent />
    </MainLayout>
  );
};

export default App;
