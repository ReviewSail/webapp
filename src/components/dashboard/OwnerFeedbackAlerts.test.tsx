import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider, focusManager, onlineManager } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { OwnerFeedbackAlerts } from './OwnerFeedbackAlerts';

const mocks = vi.hoisted(() => ({user:'owner-a' as string|null,role:'admin',rpc:vi.fn(),signals:[] as AbortSignal[]}));
vi.mock('../../context/AuthContext',()=>({useAuth:()=>({session:mocks.user?{user:{id:mocks.user}}:null,role:mocks.role})}));
vi.mock('../../integrations/supabase/client',()=>({supabase:{rpc:(...args:unknown[])=>{
  // Mirror Supabase's thenable query builder and abortSignal.
  const result=Promise.resolve().then(()=>mocks.rpc(...args));
  return Object.assign(result,{abortSignal:(signal:AbortSignal)=>{mocks.signals.push(signal);return result;}});
}}}));
const snapshot=(extra:Record<string,unknown>={})=>({version:'v1',data:{accountId:'account-a',email:'owner@example.invalid',enabled:false,worker:null,attentionCount:0,recent:[],...extra}});
const result=(extra:Record<string,unknown>={})=>({data:snapshot(extra),error:null});
const clients:QueryClient[]=[];
// The switch, named by its row's title.
const alerts=()=>screen.getByRole('switch',{name:'Problem alerts'});
async function flush(ms=5){await act(async()=>{await vi.advanceTimersByTimeAsync(ms);});}
async function mount(){const client=new QueryClient({defaultOptions:{queries:{retry:false}}});clients.push(client);
  const content=()=> <MemoryRouter><QueryClientProvider client={client}><OwnerFeedbackAlerts /></QueryClientProvider></MemoryRouter>;
  const view=render(content());await flush();return {...view,client,content};}
beforeEach(()=>{vi.useFakeTimers();vi.setSystemTime(new Date('2026-09-15T10:00:00Z'));mocks.user='owner-a';mocks.role='admin';mocks.signals.length=0;mocks.rpc.mockReset().mockResolvedValue(result());focusManager.setFocused(true);onlineManager.setOnline(true);});
afterEach(()=>{cleanup();clients.splice(0).forEach(c=>c.clear());vi.useRealTimers();focusManager.setFocused(undefined);});
describe('owner alert settings through React and TanStack Query',()=>{
  it('defaults off, says what alerts are for, and says nothing about sending while they are off',async()=>{
    await mount();expect(alerts()).toHaveAttribute('aria-checked','false');
    expect(alerts()).toHaveAccessibleDescription('An email right away when a guest reports a problem or rates their stay 1–3 stars, so you can act fast.');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.queryByText(/Alert sending is running|No alert emails yet|Check again/)).not.toBeInTheDocument();
    expect(screen.queryByRole('button',{name:'Check again'})).not.toBeInTheDocument();
    expect(mocks.rpc).toHaveBeenCalledWith('get_owner_alert_status_v1',{p_known_version:null});
  });
  it('warns, with a way to Guest feedback, when alerts are on and sending can’t be confirmed',async()=>{
    mocks.rpc.mockResolvedValue(result({enabled:true}));await mount();
    expect(screen.getByRole('alert')).toHaveTextContent('We can’t confirm alert emails are going out right now. Check Guest feedback until this clears.');
    expect(screen.getByRole('link',{name:'Guest feedback'})).toHaveAttribute('href','/inbox');
  });
  it('says nothing about sending when alerts are on and sending is fine',async()=>{
    mocks.rpc.mockResolvedValue(result({enabled:true,worker:{state:'ready',checkedAt:'2026-09-15T09:59:00Z'}}));await mount();
    expect(alerts()).toHaveAttribute('aria-checked','true');expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
  it('does not read or display owner data for staff or logged-out users',async()=>{
    mocks.role='staff';const view=await mount();expect(mocks.rpc).not.toHaveBeenCalled();expect(screen.queryByText('Problem alerts')).not.toBeInTheDocument();
    mocks.role='admin';mocks.user=null;view.rerender(view.content());await flush();expect(mocks.rpc).not.toHaveBeenCalled();
  });
  it('requires a verified email before enabling',async()=>{
    mocks.rpc.mockResolvedValue(result({email:null}));await mount();expect(alerts()).toBeDisabled();
    expect(screen.getByText('Confirm your sign-in email to turn these on.')).toBeInTheDocument();
  });
  it('waits for matching acknowledgement; double clicks make only one opt-in call',async()=>{
    const view=await mount();let finish!:(x:unknown)=>void;
    mocks.rpc.mockImplementation((name:string)=>name==='set_owner_alert_preference_v1'?new Promise(resolve=>{finish=resolve;}):result({enabled:true}));
    fireEvent.click(alerts());fireEvent.click(alerts());await flush();
    expect(alerts()).toHaveAttribute('aria-checked','false');expect(alerts()).toHaveAttribute('aria-busy','true');expect(screen.queryByText(/Problem alerts are on/)).not.toBeInTheDocument();
    expect(mocks.rpc.mock.calls.filter(c=>c[0]==='set_owner_alert_preference_v1')).toEqual([['set_owner_alert_preference_v1',{p_enabled:true,p_account_id:'account-a'}]]);
    finish({data:{enabled:true,accountId:'account-a'},error:null});await flush();
    expect(alerts()).toHaveAttribute('aria-checked','true');expect(screen.getByRole('status')).toHaveTextContent('from now on');
    expect(view.client.getQueryData(['owner-alerts','owner-a'])).toMatchObject({enabled:true});
  });
  it.each([{data:null,error:null},{data:{enabled:true,accountId:'foreign'},error:null},{data:{enabled:false,accountId:'account-a'},error:null},{data:null,error:{message:'offline'}}])('does not claim preference success for unconfirmed save: %j',async ack=>{
    await mount();mocks.rpc.mockResolvedValue(ack);fireEvent.click(alerts());await flush();
    expect(alerts()).toHaveAttribute('aria-checked','false');expect(screen.getByText(/couldn’t confirm the change/)).toBeInTheDocument();expect(screen.queryByText(/Problem alerts are on/)).not.toBeInTheDocument();
  });
  it('explains in-flight mail after confirmed opt-out',async()=>{
    mocks.rpc.mockResolvedValue(result({enabled:true}));await mount();
    mocks.rpc.mockImplementation(name=>name==='set_owner_alert_preference_v1'?{data:{enabled:false,accountId:'account-a'},error:null}:result());
    fireEvent.click(alerts());await flush();expect(screen.getByRole('status')).toHaveTextContent('already on its way may still arrive');
  });
  it('labels provider acceptance honestly and exposes held/failed statuses',async()=>{
    mocks.rpc.mockResolvedValue(result({attentionCount:2,worker:{state:'ready',checkedAt:'2026-09-15T10:00:00Z'},recent:[
      {id:'a',property:'House',createdAt:'2026-09-15T09:58:00Z',status:'accepted',reason:null},
      {id:'b',property:'House',createdAt:'2026-09-15T09:59:00Z',status:'uncertain',reason:'transport_interrupted'},
      {id:'c',property:'House',createdAt:'2026-09-15T10:00:00Z',status:'failed',reason:'daily_limit'},
    ]}));await mount();expect(screen.queryByText(/Alert settings/, {selector:'summary'})).not.toBeInTheDocument();fireEvent.click(screen.getByText('Last 3 alert emails'));
    expect(screen.getByText('Handed to the email service')).toBeVisible();expect(screen.getByText(/not tried again, to avoid a duplicate/)).toBeVisible();
    expect(screen.getByText(/50 alerts in 24 hours/)).toBeVisible();expect(screen.getByRole('alert')).toHaveTextContent('2 alert emails may not have arrived');
  });
  it('uses conditional polling, pauses in background and refreshes on focus',async()=>{
    await mount();mocks.rpc.mockResolvedValue({data:{version:'v1',data:null},error:null});await flush(30_000);
    expect(mocks.rpc).toHaveBeenLastCalledWith('get_owner_alert_status_v1',{p_known_version:'v1'});
    const before=mocks.rpc.mock.calls.length;act(()=>focusManager.setFocused(false));await flush(60_000);expect(mocks.rpc).toHaveBeenCalledTimes(before);
    act(()=>focusManager.setFocused(true));await flush();expect(mocks.rpc).toHaveBeenCalledTimes(before+1);
  });
  it('does not turn an unknown status or broken connection into a successful/off state',async()=>{
    mocks.rpc.mockResolvedValue({data:{version:'v-bad',data:null},error:null});await mount();
    expect(screen.getByText(/couldn’t check problem alerts/)).toBeInTheDocument();expect(screen.queryByRole('switch')).not.toBeInTheDocument();
    mocks.rpc.mockResolvedValue(result());fireEvent.click(screen.getByRole('button',{name:'Try again'}));await flush();
    expect(alerts()).toHaveAttribute('aria-checked','false');expect(screen.queryByText(/couldn’t check problem alerts/)).not.toBeInTheDocument();
  });
  it('purges private status on access denial and logout',async()=>{
    const view=await mount();expect(alerts()).toBeInTheDocument();mocks.rpc.mockResolvedValue({data:null,error:{code:'42501'}});await flush(30_000);
    expect(screen.queryByRole('switch')).not.toBeInTheDocument();expect(screen.getByText(/Only an administrator can see problem alerts/)).toBeInTheDocument();
    mocks.user=null;view.rerender(view.content());await flush();expect(screen.queryByText('Problem alerts')).not.toBeInTheDocument();
  });
  it('does not show a previous owner’s late query after switching users',async()=>{
    let finish!:(x:unknown)=>void;mocks.rpc.mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve;}));const view=await mount();
    // The second owner's alerts are on; the first owner's late answer says off.
    mocks.user='owner-b';mocks.rpc.mockResolvedValue(result({email:'second@example.invalid',accountId:'account-b',enabled:true}));view.rerender(view.content());await flush();
    finish(result());await flush();expect(mocks.signals[0].aborted).toBe(true);expect(alerts()).toHaveAttribute('aria-checked','true');
    expect(view.client.getQueryData(['owner-alerts','owner-a'])).toBeUndefined();
  });
  it('does not recreate cleared private cache from a late preference save after logout',async()=>{
    const view=await mount();let finish!:(x:unknown)=>void;
    mocks.rpc.mockImplementation(name=>name==='set_owner_alert_preference_v1'?new Promise(resolve=>{finish=resolve;}):result());
    fireEvent.click(alerts());await flush();
    mocks.user=null;view.rerender(view.content());await flush();view.client.clear();
    finish({data:{enabled:true,accountId:'account-a'},error:null});await flush();
    expect(view.client.getQueryData(['owner-alerts','owner-a'])).toBeUndefined();expect(screen.queryByText('Problem alerts')).not.toBeInTheDocument();
  });
});
