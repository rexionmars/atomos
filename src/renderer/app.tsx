import React from 'react';
import { useUIStore, type ActivePage } from './stores/ui.store';
import MainLayout from './components/templates/main_layout';
import CapturePage from './components/pages/capture_page';
import RobotPage from './components/pages/robot_page';
import ChemicalAnalysisPage from './components/pages/chemical_analysis_page';
import SpectralAnalysisPage from './components/pages/spectral_analysis_page';
import AppliedAnalysisPage from './components/pages/applied_analysis_page';
import SoilAnalysisPage from './components/pages/soil_analysis_page';
import MeatAnalysisPage from './components/pages/meat_analysis_page';

const pageComponents: Record<ActivePage, React.FC> = {
  capture:  CapturePage,
  robot:    RobotPage,
  chemical: ChemicalAnalysisPage,
  spectral: SpectralAnalysisPage,
  applied:  AppliedAnalysisPage,
  soil:     SoilAnalysisPage,
  meat:     MeatAnalysisPage,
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
