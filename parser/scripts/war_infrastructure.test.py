import json
from pathlib import Path
from unittest import TestCase
from unittest.mock import patch
import war_infrastructure as w

START = 1793120403
AS_OF = START + 700
SIDE = 'WARDENS'
ENEMY = 'COLONIALS'
WAR = dict(warId='war', warNumber=142, conquestStartTime=START*1000, conquestEndTime=None, winner='NONE')


def e(i, code, verb, actor=SIDE):
    return w.Event(START+180*i, i, code, 'Test Region', 'Test Site', verb, actor)


def sites(events, end=START + 10000, **kw):
    return [s for s, _, _ in w.find_candidates(events, START, end, **kw)]


def html(events, mapping, number=142, updated=AS_OF):
    states = [{'mapName':'Conquest_Total','displayName':'','time':updated,'day':1,'mapItems':None},
              {'mapName':'TestRegionHex','displayName':'Test Region','mapItems':{'mapItems':mapping}}]
    lines = [f'<span>World Conquest {number}</span>\nvar jsStates = {json.dumps(states)};\n']
    for event in events:
        suffix = {33:'Storage Facility', 45:'Relic Base', 52:'Seaport', 56:'Town Base T1', 57:'Town Base T2', 88:'Aircraft Depot'}[event.code]
        lines.append(f"<li data-iconType='{event.code}' class='' title='[{event.id}]'><span class='{event.actor}'><img src='images/MapIcons/cache/MapIcon.png' /> {event.region} -  {event.site} {suffix} was {event.verb} by {event.actor.title()}</span><span class='{event.actor}'> Game Day 1, <span class='time'>{event.ts}</span></span></li>")
    return ''.join(lines)


class Selection(TestCase):
    def test_neutral_and_flip(self):
        relic = [e(1, 45, 'Taken'), e(2, 88, 'Under Construction')]
        self.assertEqual([(s['cohort'],s['base'],s['kind']) for s in sites(relic)], [('neutral','relic','aircraft-depot')])
        flip = [e(1,56,'Lost',ENEMY), e(2,56,'Taken'), e(3,52,'Lost',ENEMY)]
        self.assertEqual(sites(flip)[0]['cohort'],'flip')
        self.assertEqual(sites(flip)[0]['capturedAt'],w.iso(flip[1].ts))

    def test_stop_loss_retake_start_and_completed(self):
        open_spell = [e(1,56,'Taken'), e(2,33,'Under Construction')]
        for tail in ([e(3,56,'Lost')], [e(3,56,'Lost'),e(4,56,'Taken')], [e(3,56,'Under Construction',ENEMY)],
                     [e(3,33,'Taken'),e(4,33,'Lost')], [e(3,52,'Taken')]):
            self.assertEqual(sites(open_spell+tail),[])
        self.assertEqual(sites([e(1,33,'Taken'),e(2,56,'Taken'),e(3,33,'Lost')]),[])
        self.assertEqual(sites([e(1,56,'Taken'),e(2,33,'Lost')]),[])

    def test_upgrade_preserves_anchor(self):
        hold = [e(1,56,'Taken'), e(2,33,'Under Construction'), e(3,56,'Lost')]
        upgrade = w.Event(hold[-1].ts+60, 4, 57, 'Test Region','Test Site','Upgraded to T2',SIDE)
        self.assertEqual(sites(hold+[upgrade])[0]['capturedAt'],w.iso(hold[0].ts))

    def test_future_data_and_roster_cannot_assert_rebuild(self):
        hold = [e(1,56,'Taken')]
        roster = {('test region','test site','depot')}
        self.assertEqual(sites(hold, roster=roster),[])
        evidence = hold + [e(3,33,'Under Construction')]
        future = evidence + [e(4,33,'Taken'),e(5,56,'Lost')]
        self.assertEqual(sites(future,end=evidence[-1].ts),sites(evidence))
        self.assertEqual(sites(future,end=evidence[0].ts),[])

    def test_missing_stale_wrong_war_page(self):
        for page, reason, horizon in [('', 'event-war-unverified', AS_OF),
             (html([], [], number=143), 'event-war-unverified', AS_OF),
             (html([], []), 'event-history-incomplete', AS_OF),
             (html([e(1,56,'Taken')], []), 'event-feed-stale', AS_OF+7200)]:
            with self.assertRaises(w.Unavailable) as ctx:
                w.parse_page(page,142,START,horizon)
            self.assertEqual(ctx.exception.reason,reason)

    def test_live_positive_official_independent_confirmation(self):
        base = dict(iconType=56,teamId=SIDE,flags=8,x=0.2,y=0.3,name='Test Site Town Base T1')
        asset = dict(iconType=33,teamId='NONE',flags=0,x=0.21,y=0.31,name='Test Site Storage Facility')
        page = html([e(1,56,'Taken')],[base,asset])
        official = [w.marker(base),w.marker(asset)]
        with patch.object(w,'fetch_war',return_value=WAR), patch.object(w,'time',return_value=AS_OF), \
             patch.object(w,'fetch',return_value=page.encode()), patch.object(w,'fetch_map',return_value=official):
            self.assertEqual(len(w.refresh()['sites']),1)
        for info in [None,official[:1], [official[0],w.marker({**asset,'teamId':SIDE})]]:
            with patch.object(w,'fetch_war',return_value=WAR), patch.object(w,'time',return_value=AS_OF), \
                 patch.object(w,'fetch',return_value=page.encode()), patch.object(w,'fetch_map',return_value=info):
                out = w.refresh()
                self.assertEqual(out['status'],'unavailable')
                self.assertFalse(out['sites'])

    def test_official_completed_setup_and_failed(self):
        with patch.object(w,'fetch_war',return_value={**WAR,'conquestEndTime':AS_OF*1000,'winner':SIDE}):
            self.assertEqual(w.refresh()['reason'],'war-completed')
        with patch.object(w,'fetch_war',return_value={**WAR,'conquestStartTime':None}):
            self.assertEqual(w.refresh()['reason'],'war-not-started')
        with patch.object(w,'fetch',side_effect=TimeoutError):
            self.assertEqual(w.refresh()['reason'],'war-source-unavailable')

    def test_historical_fixture(self):
        root=Path(__file__).resolve().parents[2]
        cache=root/'tmp/industry-timing'
        if not all((cache/name).is_file() for name in ('wc142-war.json','WC142.html','capture_spells.csv')):
            self.skipTest('optional raw WC142 research cache not installed')
        raw=json.loads((cache/'wc142-war.json').read_text())
        roster=w.roster_keys(cache/'capture_spells.csv',142)
        data=w.replay(raw,(cache/'WC142.html').read_text(),w.utc_timestamp('2026-10-29T18:00:00Z'),roster)
        expect=json.loads((root/'parser/examples/war-dashboard/infrastructure.json').read_text())
        self.assertEqual(data,expect)
        self.assertEqual(len(data['sites']),3)


if __name__ == '__main__':
    import unittest
    unittest.main()
