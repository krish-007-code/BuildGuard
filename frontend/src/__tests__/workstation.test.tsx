import '@testing-library/jest-dom/vitest';
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { App } from '../App';

describe('BuildGuard AI Workstation Shell', () => {
  it('renders launch welcome page with Start your construction button', () => {
    render(<App />);
    expect(screen.getAllByText(/BuildGuard AI/i).length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: /Start your construction/i })).toBeInTheDocument();
  });
});
