'use client';

import React from 'react';

interface MainContentProps {
  children: React.ReactNode;
}

const MainContent: React.FC<MainContentProps> = ({ children }) => {
  return (
    <main
      id="main-content"
      tabIndex={-1}
      className="relative flex flex-1 min-w-0 h-screen flex-col overflow-hidden p-2.5 pl-1.5 focus:outline-none"
    >
      <div className="glass-surface relative flex flex-1 min-h-0 min-w-0 flex-col overflow-hidden rounded-2xl">
        {children}
      </div>
    </main>
  );
};

export default MainContent;
