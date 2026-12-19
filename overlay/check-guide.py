"""Offline audit. No app constants used to derive the reference results."""
import csv
from decimal import Decimal as D
from pathlib import Path
import sys

# Transcribed from the eight-rung guide, pages 1–3, checked against a
# separately recorded no-value run. The log cannot verify paid terms.
with Path(sys.argv[1]).open() as f:
    rows = list(csv.DictReader(f))
payouts = [D(c)/100 for c in (625,1000,1625,2750,5000,10000,25000,50000)]
assert [int(r['round']) for r in rows] == list(range(1,9))
assert [D(r['multiplier'])*5 for r in rows] == payouts
assert [int(r['picks_required']) for r in rows] == [2]+[1]*7
one_step = [625,615,591,550,500,400,500] # tenths of a percent
continued = [535,521,504,479,447,400,500]
def value(i,p):
    v=payouts[-1]
    for c in reversed(payouts[i:-1]):
        v=max(c,p*v)
    return v
print('Guide, $5 example. Round offered / one-step % / continuing %')
assert round((D(5)/payouts[0]).sqrt()*1000)==894
print('R1', 5/payouts[0]*100, 'joint, no cash option')
for i,c in enumerate(payouts[:-1]):
    q=c/payouts[i+1]
    # Bisect the indifference point with optimal stopping at later rungs.
    lo,hi = D(0),D(1)
    for _ in range(80):
        p=(lo+hi)/2
        if p*value(i+1,p)>c: hi=p
        else: lo=p
    # Independent closed form, checking every possible future stopping rung.
    best=min((c/n)**(D(1)/k) for k,n in enumerate(payouts[i+1:],1))
    assert abs(best-p)<D('1e-22')
    print('R%d to R%d'%(i+1,i+2),round(q*100,6),round(p*100,6))
    assert round(q*1000)==one_step[i] and round(p*1000)==continued[i]
for percent,spots,fixed in [
    (50,[625,1000,1625,3125,6250,12500,25000],[156,125,102,86,78,78,98,98]),
    (55,[761,1384,2516,4575,8319,15125,27500],[189,166,149,138,138,152,209,230]),
    (60,[1400,2333,3888,6480,10800,18000,30000],[225,216,211,214,233,280,420,504])]:
    p=D(percent)/100
    for i,c in enumerate(payouts):
        assert abs(p**(i+2)*c*100-fixed[i])<=D('.5')
        if i<7: assert abs(value(i,p)*100-spots[i])<=D('.5')
print('All one-step, continuing, fixed-plan and spot values match at printed precision.')
