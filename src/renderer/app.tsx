import React from 'react';
import { useUIStore, type ActivePage } from './stores/ui.store';
import MainLayout from './components/templates/main_layout';
import CapturePage from './components/pages/capture_page';
import AnalysisPage from './components/pages/analysis_page';
import RobotPage from './components/pages/robot_page';

const pageComponents: Record<ActivePage, React.FC> = {
  capture: CapturePage,
  analysis: AnalysisPage,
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
