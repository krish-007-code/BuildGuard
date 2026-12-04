import '@testing-library/jest-dom/vitest';
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { App } from '../App';

describe('BuildGuard AI Workstation Shell', () => {
  it('renders login gate with seeded role quick-fill buttons', () => {
    render(<App />);
    expect(screen.getByText(/BuildGuard AI Workstation/i)).toBeInTheDocument();
    expect(screen.getByText(/DEMO DATA/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Admin' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Engineer' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Viewer' })).toBeInTheDocument();
  });
});
