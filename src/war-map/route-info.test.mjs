import { expect, it } from 'vitest'
import { roadDirections } from './route-info.mjs'

it('reports turns at shared road nodes, not polyline bends or terrain joins', () => {
  const a = [0,0], junction = [10,0], bend = [10,-5], b = [15,-10]
  const edge = to => ({ from:'junction', to, kind:'road', borderCrossings:0 })
  const graph = { nodes:new Map([['junction',junction]]), incident:new Map([['junction',[edge('a'),edge('b'),edge('c')]]]) }
  const route = { shape:[a,junction,bend,b], metres:110, roadOnly:true }
  const steps = roadDirections(graph, route)
  expect(steps.map(s => s.text)).toEqual(['Head east','Turn left','Reach waypoint 2'])
  expect(steps[1].after + steps[2].after).toBeCloseTo(110)
  expect(roadDirections(graph, { ...route, roadOnly:false })).toEqual([])
})
