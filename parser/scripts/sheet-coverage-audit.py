#!/usr/bin/env python3
"""Inventory cached Google CSV tabs and compare explicitly mapped catalog values, offline."""

import argparse
from ast import literal_eval
import csv
import json
import math
import re
from collections import Counter, defaultdict
from pathlib import Path


CATALOG = {
    'Vehicles', 'Ships', 'Aircraft', 'Weapons', 'Ammo', 'Grenades', 'Melee Weapons',
    'Structures (Tripods)', 'Structures (Emplacements)', 'Structures (Shippables)',
    'Structures (Bunkers)', 'Structures (Facilities)', 'Structures (Other)',
    'Logistics Items', 'Items (Factory)', 'Items (MPF)', 'Uniforms',
}
PROFILES = {
    'Vehicle Movement Profiles': ('vehicleMovementProfileType', 'vehicleMovementProfile', 'vehicleMovementProfiles'),
    'Vehicle Profiles': ('vehicleProfileType', 'vehicleProfile', 'vehicleProfiles'),
    'Structure Profiles': ('profileType', 'structureProfile', 'structureProfiles'),
    'Item Profiles': ('itemProfileType', 'itemProfile', 'itemProfiles'),
}


def camel(label):
    words = re.sub(r'^b(?=[A-Z])', '', label.split(' (')[0]).split()
    return words[0][0].lower() + words[0][1:] + ''.join(words[1:])


def paths(rows):
    result = {}
    for group, labels in rows.items():
        for entry in labels.split('|'):
            label, _, key = entry.partition('=')
            result[label] = f'{group}.{key or camel(label)}' if group else key or camel(label)
    return result


COMMON = paths({'': 'Name=displayName|Description|TechID=techId|Armour Type=armourType|Build Category|Build Location Type'})
STRUCTURE = paths({'structureData': 'Max Health|Repair Cost|Decay Start Hours|Decay Duration Hours|Structural Integrity|Stored Item Capacity|bCanBeHarvested|IsVaultable|bIsDamagedWhileDrivingOver=damagedWhileDrivingOver',
                   'huskData': 'Max Health 2=maxHealth',
                   'structureBuild': 'bRequiresShovelToBuild|bDisableModificationSlotValidation|bClearModificationsOnDowngrade|bAllowNearEnemy|bIsBlankFortPiece|Upgrade Structure Code Name|Conversion Code Names|TechComponentIDs=techComponentIds|Concrete Settle Duration Mins',
                   'structureBuild.claim': 'ClaimStatus.bIsEnabled=isEnabled|Claim: Enabled=isEnabled|ClaimStatus.bCanBeDemolished=canBeDemolished|ClaimStatus.bCanBuildSiteBeDemolished=canBuildSiteBeDemolished|bCanBeDemolished|bCanBuildSiteBeDemolished',
                   'structureOperating': 'Base Shelter Bonus|Power Consumed|Required Power For Firing|Required Power For Rotation|Emplaced Tracking Modifier|Emplaced Incoming Damage Modifier|bRotateDropLocation|bDropsLargeMaterialsWhenDestroyed|Max Depth Below Surface|Max Height Above Surface|bCanDeployBelowSurface|Min Deployment Depth|Max Deployment Depth|Reserve Power Max Amount',
                   'structureOperating.waterTank': 'Water Tank Capacity=capacityLiters|Water Tank Item Codename=codeName|bCanRefuelFromTanker',
                   'structureOperating.probe': 'Probe Type=type|Probe Cooldown Time=fireProbeCooldownTime|bCanInterruptListening|bRainAffectsListeningRadius',
                   '': 'Tier|Detection Radius|Map Intelligence Type=mapIntelType|RamDamageReceivedFlags|Listening Radius Min|Listening Radius Max'})
COLUMNS = {
    'Vehicles': paths({
        '': 'VehicleBuildType|VehicleProfileType|VehicleMovementProfileType|ArmourType|BoostSpeedModifier|BoostGasUsageModifier|VehiclesPerCrateBonusQuantity=vehiclesPerCrateBonus|Map Intel: Transmit Period Seconds=intelTransmitPeriodSeconds|Map Intel: DetectionRadius=detectionRadius',
        'vehicleData': 'Max Health|MinorDamagePercent|MajorDamagePercent|Repair Cost|ResourcesPerBuildCycle|ItemHolderCapacity|Fuel Capacity|Fuel Consumption Per Second|Swimming Fuel Consumption Modifier|Default Surface Movement Rate|Offroad Snow Penalty|Reverse Speed Modifier|Rotation Rate|Rotation Speed Cutoff|SpeedSqrThreshold|EngineForce|MassOverride|TankArmour|Min Tank Armour Percent|Min Penetration Chance=tankArmourMinPenetrationChance|bHasTierUpgrades',
        'vehicleMovementProfile': 'CenterOfGravityHeight|BrakeForce|HandbrakeForce|AirResistance|RollingResistance|Mass|Towing Resistance',
        'vehicleMovementInputs': 'MaxWalkSpeed=MaxWalkSpeed|EngineForce (Blueprint)=EngineForce',
    }),
    'Vehicle Movement Profiles': paths({'': 'bSupportsManualLowGear|MuddynessDecayPerDistance|MuddynessDecayPerDistanceInWater|ExtinguishingDamageMultiplier|DamageToMuddyness|Mass|Max Encumbrance Mass Override|Brake Force|Handbrake Force|Air Resistance|Rolling Resistance|Towing Resistance|Low Speed Engine Force Multiplier|Low Gear Cutoff|Center Of Gravity Height|bUsesDifferentialSteering|bCanRotateInPlace|EncumbrancePerMuddyness|MassPerMuddyness'}) | {f'{c}.ObjectPath': camel(c) + 'ObjectPath' for c in (
        'FrontGripCurve', 'RearGripCurve', 'EngineForceMultiplierCurve', 'LowGearEngineForceMultiplierCurve', 'MuddynessPerDistanceCurve')},
    'Vehicle Profiles': paths({'': 'bUsesRollTrace|bCanTriggerMine|bCanTriggerInfantryMine|bCanTriggerWaterMine|bUsesGas|DrivingSpeedThreshold|MaxVehicleAngle|bEnableStealth|DamageDrivingOverStructures|DamageDrivingOverIce|bIsAllowedToLoadMultiple|bCanUseStructures|RamDamageDealtFlags'}),
    'Ships': paths({'': 'Fuel Type=vehicleFuel.codeName|Fuel Capacity=vehicleData.fuelCapacity|Intel: Transmit Period=intelTransmitPeriodSeconds|Intel: Detection Radius=detectionRadius', 'shipData': 'Seconds To Max RPM=SecondsToMaxRPM|Max Propeller RPM=MaxPropellerRPM|Max Rudder Angle=MaxRudderAngle|Rudder Turn Rate=RudderTurnRate|Fp=Fp|Fs=Fs|Drag Reference Speed=DragReferenceSpeed|Cpd1=Cpd1|Cpd2=Cpd2|Csd1=Csd1|Csd2=Csd2|Slamming Power=SlammingPower|Gamma Max=GammaMax|Cad=Cad|Rudder Length=RudderLength|Rudder Depth=RudderDepth|Thrust Vectoring Percent=ThrustVectoringPercent|Max Dive Plane Angle=MaxDivePlaneAngle|Dive Plane Turn Rate=DivePlaneTurnRate|Vertical Thrust Vectoring Percent=VerticalThrustVectoringPercent|Ballast Flood Rate=BallastFloodRate|Ballast Blow Rate=BallastBlowRate|Fully Flooded Engine Force Multiplier=FullyFloodedEngineForceMultiplier|Beached Engine Force Multiplier=BeachedEngineForceMultiplier'}),
    'Aircraft': paths({'': 'Vehicle Build Type|bIsReserveStockpiled=vehicleStockpile.reserveFlag|Fuel Type=vehicleFuel.codeName|Fuel Capacity=vehicleData.fuelCapacity',
                       'airData': '|'.join(k + '=' + k.replace(' ', '') for k in (
                           'Engine Power', 'Max Speed', 'Max Speed From Engine', 'Max Engine RPM', 'Overspeed Engine RPM',
                           'Max Reverse Throttle Pct', 'Max Reverse Throttle Speed', 'Simulation Scale', 'Wheel Brake Coefficient',
                           'Suspension Stiffness', 'Suspension Damping', 'Tail Suspension Stiffness', 'Tail Suspension Damping',
                           'Normalized Crash Damage Per Second', 'Crash Damage Angle Threshold', 'Assist Mode Max Roll', 'Assist Mode Max Pitch',
                           'Min Speed Flaps', 'Min Speed Offset')) + '|Max Speed From Engine (Unsupported Surface)=MaxSpeedFromEngineUnsupportedSurface|Max Speed Missing Part Multiplier=MaxSpeedFromEngineMissingPartMultiplier'}),
    'Mount Points': paths({'': 'Parent=parent|Name=stationName|Max Ammo=magazineSize|Firing Duration (Delay between refire)=firingDurationSeconds|Reload Duration=reloadSeconds|Max Horizontal Deviation (deg)=maxHorizontalDeviationDegrees|Min Yaw=minYawDegrees|Max Yaw=maxYawDegrees|Min Pitch=minPitchDegrees|Max Pitch=maxPitchDegrees|Min Distance (Range)=minRangeCm|Max Distance (Range)=maxRangeCm'}),
    'Weapons': paths({
        '': 'Encumbrance|Cover Mitigation Type|Grenade Ammo (Mounted Grenade Launcher)=grenadeAdapterAmmo',
        'itemTiming': 'Firing Rate=shotInterval|Burst Shots Amount=totalShotsFired|Burst Firing Rate|Equipping Anim. Duration=equipDuration|Unequipping Anim. Duration=unequipDuration|Shooting Anim. Duration=firingActivityDuration|Reloading Anim. Duration=reloadActivityDuration|Grenade Reload Duration (Mounted Grenade Launcher)=grenadeReloadDuration',
        'weaponData': 'Clip Size=maxAmmo|Suppression Multiplier|Max Apex Half Angle|Baseline Apex Half Angle|Stability Cost Per Shot|Agility|ShoulderingDuration|MinShoulderingDuration|StaggerModifier|Cover Provided|Stability Floor From Movement|Stability Gain Rate|Stability Gain Rate From Cover|Maximum Range|Maximum Reachability|Damage Multiplier|Artillery Accuracy Min. Dist.=artilleryAccuracyMinDist|Artillery Accuracy Max. Dist.=artilleryAccuracyMaxDist|Max Vehicle Deviation Angle|Added Burning Multiplier|Armour Damage Modifier|Target Stability Reduction Per Shot|Breaching Modifier',
        'utilityData': 'bRequiresCoverOrLowStanceToInvoke|bCanFireFromVehicle',
    }) | {f'{field} ({label})': f'weaponData.movement.{stance}.{camel(field)}'
          for field in ('Turn Rate', 'Move Speed') for label, stance in (('Walking','walk'),('Crouch','crouch'),('Prone','prone'),('Sprint','sprint'))},
    'Ammo': paths({'': 'Encumbrance', 'ammoData': 'Damage|Suppression|Explosion Radius|Damage Inner Radius|Damage Falloff|Accuracy Radius|Environment Impact Amount|Added Burning|Added Heat|Breaching Modifier',
                   'ammoPenetration': 'Tank Armour Effect Type|Tank Armour Penetration Factor|bApplyTankArmourMechanics|bApplyTankArmourAngleRangeBonuses'}),
    'Grenades': paths({'grenadeData': 'Min. Toss Speed=minTossSpeed|Max. Toss Speed=maxTossSpeed|Grenade Fuse Timer|Grenade Range Limit'}),
    'Melee Weapons': paths({'meleeData': 'Charging Max Speed Modifier|Blocking Max Speed Modifier',
                            'meleeData.quickAttack': 'Quick Attack Stamina Cost=staminaCostNormalized|Quick Attack Delay=delay|Quick Attack Damage=damage',
                            'meleeData.longAttack': 'Long Attack Stamina Cost=staminaCostNormalized|Long Attack Delay=delay|Long Attack Damage=damage',
                            '': 'Encumbrance|EquipmentSlot|ItemCategory|ItemProfileType'}),
    'Structure Profiles': paths({'': 'bSupportsAdvancedConstruction|bHasDynamicStartingCondition|bIsRepairable|bIsOnlyMountableByFriendly|bIsUpgradeRotationAllowed|bIsUsableFromVehicle|bAllowUpgradeWhenDamaged|bCanOverlapNonBlockingFoliage|bDisallowAdjacentUpgradesInIsland|bIncludeInStructureIslands|bCanDecayBePrevented|VerticalEjectionDistance|bEnableStealth|bIsRuinable|bBypassesRapidDecayForNearbyStructures=bypassesRapidDecayForNearbyStructures|bUsesImpactsMaterial|bIsBurnable'}),
    'Logistics Items': paths({'': 'Quantity Per Crate|Crate Production Time|Single Retrieve Time|Crate Retrieve Time|Research Level|Encumbrance|EquipmentSlot|ItemCategory|ItemProfileType'}),
    'Item Profiles': paths({'': 'bIsStockpilable|bIsStackable|bIsConvertibleToCrate|bIsCratable|bIsStockpiledWithAmmo|bUsableInVehicle|Stack Transfer Limit|Retrieve Quantity|Reserve Stockpile Max Quantity'}),
    'Items (Factory)': paths({'': 'QuantityPerCrate|CrateProductionTime|Type=productionCategories.factoryQueueType'}),
    'Items (MPF)': paths({'': 'QuantityPerCrate|VehiclesPerCrateBonusQuantity=vehiclesPerCrateBonus|Type=productionCategories.massProductionQueueType'}),
    'Uniforms': paths({'': 'Encumbrance|Equipped Encumbrance', 'uniformData': 'Uniform Type=type|Inventory Size=itemHolderCapacity|Inventory Stack Size=stackSize|Encumbrance Modifier|Bleed Chance Modifier|bAllowRegimentFriendlyFire|bAllowPilotingAircraft|bAllowWalkingInPlane|Detection Chance|Rain Storm Mitigation|Snow Storm Mitigation|Deep Water Speed Modifier'}),
    'Items (Refinery)': paths({'': 'Refined Item ID=outputCodeName|Source Item ID=sourceCodeName|Refined Item Name=outputName|Source Item Name=sourceName|SpeedModifier|YieldModifier|MaxRefinedItemCount|TransferStackSize'}),
    'Global Movement Modifiers': paths({'': 'Physical Material Object Path=materialObjectPath|Stamina Drain Modifier|Movement Speed Modifier'}),
    'Maps': paths({'': 'Name=displayName|World Conquest Map Id=worldConquestMapId|Grid Coord X=gridCoord.x|Grid Coord Y=gridCoord.y|bIsInHexGrid|bIsIsland|Map Image Path=imageObjectPath'}),
    'Ship Rooms': paths({'': 'Parent=parent|Repair Cost|Large Repair Cost|Leak Chance|Flooded Mass|Max Leak Z|Min Leak Z|Max Leak Radius|Min Leak Radius|Hull Thickness'}),
    'Aircraft Parts': paths({'': 'Health|Damaged Threshold|Repair Cost|Collision Speed Damage Curve|bDestructionDestroysAircraft|Lift Curve Slope|Zero Lift Angle Of Attack|Positive Stall Angle|Negative Stall Angle|Skin Friction'}),
    'Resources (Fields)': paths({'': 'Name=displayName|Primary Resource=primaryResourceObjectPath',
                                 'settings': 'Spawn Period=spawnPeriodSeconds|Max Concurrent Nodes|Min Spawn Distance=minSpawnDistanceCm|Max Spawn Distance=maxSpawnDistanceCm|Primary Resource Nickname|Resources Per Replenishment|Time To Replenish=timeToReplenishSeconds|bCheckTechForSecondaryResource=checkTechForSecondaryResource|Chance To Spawn Secondary (Normalized)=chanceToSpawnSecondaryNormalized'})
    | {label: f'secondary.{i}.{field}' for i in range(1, 4) for label, field in
       ((f'Secondary Resource {i}', 'pickup.objectPath'), (f'Secondary Resource {i} Spawn Weight', 'weight'))},
    'Resources (Nodes)': paths({'': 'Possible Next Tier Resources=nextTierPaths', 'pickup': 'Resource Pickup=objectPath',
                                'settings': 'Base Amount|Base Amount Per Gather|Bonus Amount On Final Gather|Resource Level|Chance For Rare Resource|Num Next Tier Resources To Spawn|GatherXP=gatherXp'}),
    'Damage Profiles': {f'{key} Damage Mitigation': key.replace(' ', '') for key in (
        'LightVehicle', 'Tier1Tank', 'Tier2Tank', 'Tier0Structure', 'Tier1Structure', 'Tier2Structure', 'Tier2BStructure',
        'Tier3Structure', 'Tier3BStructure', 'HeavyBuildSite', 'Tier1GarrisonHouse', 'Tier2GarrisonHouse', 'Tier3GarrisonHouse',
        'Trench', 'Tier1LargeShip', 'Tier1Ship', 'Tier2Ship', 'World Structure Husk', 'Ice', 'Tier1Aircraft')},
    'Facilities (Assembly)': paths({'': 'Output=output|Required Input=requires|Production Time=duration'}),
    'Facilities (Mods)': paths({'': 'Name=displayName|Description|Modification For=parent|bIsRemovable|bVehicleBlocksRemoval|bHiddenByDefault|TechID=techId|InfrastructureType|InfrastructureAmount'}),
    'Facilities (Processes)': paths({'': 'Duration|Power Use=configuredPowerDelta|bConsumeResourceNodes'}),
}


COLUMNS['Ships'] |= paths({
    'shipDefinition': 'Submerged Viewable Distance|Submerged Electricity Per Second|Zero Electricity Engine Thrust Multiplier|Min Crush Damage Interval|Max Crush Damage Interval|Crush Damage Interval Variance|Depth Offset|bCanMoveUnderBridges|Alternate Damage Rules Code Names|Spawn Points Category=spawnPointCategory',
    'shipDefinition.hatchState': 'Hatch State Open Animation Duration=openAnimationDuration|Hatch State Close Animation Duration=closedAnimationDuration',
}) | {f'{ballast} Ballast: {label}': f'ballasts.{ballast}.{key}'
      for ballast in ('Main', 'Negative', 'Safety') for label, key in (
        ('Flood Rate', 'floodRate'), ('Blow Rate', 'blowRate'), ('Blow Rate (No Electricity)', 'blowRateNoElectricity'),
        ('Blow Electricity Cost', 'blowElectricityCost'), ('Flooded Mass', 'floodedMass'))}
COLUMNS['Aircraft'] |= paths({'aircraftDefinition': 'bIsUsableFromVehicle|bAllowReloadAsDriver|bHasBombBayDoors|bCanLowerGearWithBombBayDoorsOpen|bCanFireWithLandingGearDown|bCanFireWithBombBayDoorsClosed'})
COLUMNS['Grenades'] |= paths({
    'grenadeDefinition.projectile': 'Grenade BP: FuseTimer=fuseTimer|Grenade BP: bProjectImpactDownward=projectImpactDownward|Grenade BP: bImpactsWater=impactsWater',
    'grenadeDefinition.throwingStability': 'Throw Stability: MaxApexHalfAngle=maxApexHalfAngle|Throw Stability: BaselineApexHalfAngle=baselineApexHalfAngle|Throw Stability: YawSettleTime=yawSettleTime|Throw Stability: YawPeneltyPct=yawPenaltyPct|Throw Stability: DistancePeneltyPct=distancePenaltyPct|Throw Stability: DistanceForMaxPenelty=distanceForMaxPenalty',
    'grenadeDefinition.explosionForce': 'Explosion: Radius=radius|Explosion: ImpulseStrength=impulseStrength|Explosion: DestructibleDamage=destructibleDamage|Explosion: ObjectTypesToAffect=objectTypesToAffect',
    'grenadeDefinition.gasVolume': 'Gas: Damage=damage|Gas: Radius=radius|Gas: InitialLifeSpan=initialLifeSpan',
})


COLUMNS['Uniforms'] |= {f'Damage Mitigation {label} {i}': f'mitigation.{i}.{key}'
                        for i in (1, 2) for label, key in (('Type', 'damageType'), ('Value', 'mitigation'))}


def raw_path_applicable(facet, path):
    if facet == 'items':
        return path in ('quantityPerCrate', 'crateProductionTime', 'singleRetrieveTime', 'crateRetrieveTime', 'researchLevel',
                        'comparison.nominalMpfItemWorkTime') or path.startswith('comparison.cost.')
    if facet == 'structures':
        return path == 'ramDamageReceivedFlags' or path.startswith((
            'structureData.', 'comparison.buildCost.', 'comparison.alternateBuildCost.'))
    return path.startswith(('uniformData.', 'mitigation.'))


COLUMNS['Vehicles'] |= paths({'vehicleDefinition.blueprintMovement':
    'EngineForce (Blueprint)=engineForce|MaxWalkSpeed|Mass|CenterOfGravityHeight|BrakeForce|HandbrakeForce|AirResistance|RollingResistance|BrakingFrictionFactor|BrakingFriction|Max. Encumbrance Mass=maxEncumbranceMass'})
COLUMNS['Vehicles']['MaxAcceleration'] = 'vehicleDefinition.blueprintMovement.maxAcceleration'
COLUMNS['Weapons'] |= paths({'itemComponent': 'Compatible Ammo=compatibleAmmoCodeName'})
COLUMNS['Uniforms'] |= paths({'uniformData': 'Stack Filter=stackFilter.mask|Encumbrance Filter=encumbranceFilter.mask'})
COLUMNS['Aircraft'] |= paths({'': 'ShippableInfo=shippableType', 'aircraftDefinition': 'Driver Type',
    'aircraftDefinition.payloadProjectile': 'Bomb Ammo Code Name=explosiveCodeName|Bomb Auto Detonate Time=autoDetonateTime|Bomb Projectile Life=initialLifeSpan|Bomb Gravity Scale=projectileGravityScale|Bomb Radius=sphereRadius|Bomb Max Drop Height=maxDropHeight|Bomb Target Distance=targetDistance|Bomb Target Depth=targetDepth|Bomb Cone Start Radius=coneStartRadius|Bomb Cone End Radius=coneEndRadius|Bomb Cone Length=coneLength'})
COLUMNS['Melee Weapons'] |= paths({'meleeDefinition': 'ChargeUpTime|QuickClickTime'}) | {
    f'{stance} Impact: {label}': f'meleeDefinition.{stance.lower()}ImpactForce.{key}'
    for stance in ('Default', 'Charged', 'Blocked') for label, key in (
        ('Radius', 'radius'), ('ImpulseStrength', 'impulseStrength'), ('ObjectTypesToAffect', 'objectTypesToAffect'))}
STRUCTURE |= paths({
    'structureOperating': 'Max Occupant Firing Arc Deviation|Initial Delay|Explosion Delay|bCanBeHidden|IgnoreDamageFromStructures',
    'structureBuild': 'Required Resource Field=requiredResourceFieldCodeName',
    'powerGrid': 'Power Delta=powerDeltaKw|Power Use=powerDeltaKw|Max Power Connections=maxConnections|Power Max Connections=maxConnections',
    'structureOperating.aiTurret': 'Maximum Range|Maximum Reachability|Min Distance (Arty)=minDistance|Max Distance (Arty)=maxDistance|AllowedTargetTypes|Firing Cone Angle',
    'structureOperating.aiTurret.primary': 'Weapon Damage|Best Jitter Cone Half Angle|Worst Jitter Cone Half Angle|Firing Period|Time To Full Fire Rate And Accuracy|Enemy Pursue Duration|Armour Damage Modifier|Target Stability Reduction Per Shot',
    'structureOperating.aiTurret.alternate': 'Weapon Damage Against Vehicles=weaponDamage',
    'comparedSeat': 'MountCodeName|bProvidesFullCover|bTeleportBack|bCheckForPlayersOnOccupy|bOccupantCrouches|bIsExposed',
    '': 'Profile Type=profileType|Valid Build Tools=validBuildToolsMask',
}) | {f'Fuel Tank {i} {label}': f'comparedTanks.{i}.{key}' for i in range(1, 4) for label, key in (
    ('Capacity', 'capacityLiters'), ('Item', 'codeName'), ('Item Codename', 'codeName'),
    ('bCanRefuelFromTanker', 'canRefuelFromTanker'), ('bCanSiphon', 'canSiphon'))}

# These columns participate in identifying the row/candidate, not independent value evidence.
REDUNDANT_IDENTITIES = {
    'Facilities (Processes)': {'Process Structure', 'Process Mod'},
    'Facilities (Assembly)': {'Process Structure', 'Process Mod', 'Output', 'Required Input'},
    'Mount Points (Seats)': {'Mount', 'Parent'},
}


def structure_join_fields(row, record):
    tanks = index(record.get('liquidStorage', []), 'codeName')
    seat_code = row.get('MountCodeName') or ''
    seats = record.get('structureOperating', {}).get('declaredSeats', [])
    selected_seat = lookup(index(seats, 'mountCodeName'), seat_code)
    return {
        'comparedTanks': {str(i): lookup(tanks, row.get(f'Fuel Tank {i} Item') or row.get(f'Fuel Tank {i} Item Codename') or '')
                          for i in range(1, 4)},
        'comparedSeat': selected_seat,
    }


COMBAT_TABS = {
    'Vehicles': 'vehicles', 'Ships': 'ships', 'Aircraft': 'aircraft', 'Weapons': 'weapons', 'Ammo': 'ammo',
    'Grenades': 'grenades', 'Melee Weapons': 'meleeWeapons', 'Damage Types': 'damageTypes', 'Mount Points': 'mountPoints',
}
SUBSYSTEMS = {'Track': 'track', 'Engine': 'fuelTank', 'Turret1': 'turret', **{f'Turret{i}': f'turret{i}' for i in range(2, 6)}}
DAMAGE_FIELDS = paths({'': 'Vehicle Subsystem Override|Tank Armour Effect Type|Tank Armour Penetration Factor|Leak Chance Multiplier|Leak Size Multiplier|bApplyTankArmourMechanics|bApplyTankArmourAngleRangeBonuses|bCanPenetrateArmour|bCanCauseLeaks|bCanRuinStructures|bAppliesBurning|bApplyDamageFalloff|bAlwaysAppliesBleeding|bNeverAppliesBleeding|bCanWoundCharacter|bBreachesBunkers|bIgnoreBreachesBunkersThreshold|bAffectedByShelterBonus|bExposeInUI'}) | {
    f'Disable Multiplier: {label}': f'subsystemDisableMultipliers.{key}' for label, key in SUBSYSTEMS.items()}
COLUMNS['Damage Types'] = paths({'': 'Name=displayName|Type (Damage Profile)=type'}) | DAMAGE_FIELDS
COLUMNS['Mount Points (Seats)'] = paths({'': 'Mount=mountCodeName|Parent=parent|bCanFireWeapon|bIsWoundable|bIsExposed'})
COLUMNS['Ammo'] |= {key: f'damageDefinition.{value}' for key, value in DAMAGE_FIELDS.items()}
COLUMNS['Ammo']['Damage Type Display Name'] = 'damageDefinition.displayName'
COMBAT_MOUNT = paths({
    '': 'Suppression Multiplier|Max Horizontal Deviation (deg)|Max Vertical Deviation (deg)|Cover Provided|Tracking Speed|Tracking Threshold|Min Distance (Range)|Max Distance (Range)|Max Reachability (Range)|Scope Radius|Min Yaw|Max Yaw|Min Pitch|Max Pitch|Firing Duration (Delay between refire)|Reload Duration|Max Ammo|Damage Multiplier|Artillery Accuracy Min Distance=artilleryAccuracyMinDist|Artillery Accuracy Max Distance=artilleryAccuracyMaxDist|Added Burning Multiplier|Firing Impulse|Armour Damage Modifier|Target Stability Reduction Per Shot|Breaching Modifier',
    'firingCone': 'Max Apex Half Angle (Firing Cone)|Baseline Apex Half Angle (Firing Cone)|Stability Cost Per Shot (Firing Cone)|Agility (Firing Cone)|Stability Floor From Movement (Firing Cone)|Stability Gain Rate (Firing Cone)',
    'component': 'Name=displayName|Firing Rate|Damage Delay|Fire Delay|Ammo Name|Ammo Slot Amount=ammoSlotFilterAmount|Multi Ammo=compatibleAmmoNames|Multi Ammo Amounts=ammoSlotFilterAmounts|Aim Offset Enabled|Aim Offset Start Range (cm)|Aim Right Offset Amount (cm)|Aim Distance Offset Amount (cm)|Use Character Rotation For Aim|Camera Arm Length Override|Camera Lerp Modifier Override',
})


def combat_paths(tab):
    path_by_table = {'Vehicles': 'vehicleData', 'Ships': 'shipData', 'Aircraft': 'airData', 'Weapons': 'weaponData',
                     'Ammo': 'ammoData', 'Grenades': 'grenadeData', 'Melee Weapons': 'meleeData'}
    group = path_by_table.get(tab)
    if tab == 'Mount Points':
        return COMBAT_MOUNT
    if not group:
        return {}
    fields = {label: 'combat.' + value.split('.', 1)[1][0].lower() + value.split('.', 1)[1][1:]
              for label, value in COLUMNS[tab].items() if value.startswith(group + '.')}
    if tab == 'Weapons':
        fields = {k: v.replace('.turnRate', '.turnRateScale').replace('.moveSpeed', '.walkingSpeedScale') if '.movement.' in v else v for k, v in fields.items()}
    if tab == 'Aircraft':
        fields |= paths({'combat': 'Wheel Grip Curve|Wheel Rolling Resistance Curve|Wheel Rolling Resistance Unsupported Surface Curve|Supported Surface Types|Wheel Brake Coefficient|Collision Speed Damage Curve|Trim Curve Table|AirDensityCurve=airDensityCurve'})
        fields |= paths({'combat': 'Max Control Deflections|Control Change Rate'})
        for control in ('Elevator', 'Yaw', 'Rudder', 'Aileron', 'Throttle'):
            fields[f'{control} Control Vector'] = f'combat.{control.lower()}Control.pid'
            for label, key in (('Integral Saturation', 'integralSaturation'), ('Output Saturation', 'outputSaturation')):
                fields[f'{control} Control {label}'] = f'combat.{control.lower()}Control.{key}'
    if tab == 'Vehicles':
        fields |= {f'Disable Chance: {label}': f'combat.subsystemDisableChances.{key}' for label, key in SUBSYSTEMS.items()}
    return fields


def seat_index(combat):
    groups = defaultdict(list)
    owners = defaultdict(list)
    for key, packages in combat.get('mountSeats', {}).items():
        owners[key.casefold()].extend(packages.values())
    templates = defaultdict(list)
    for package, seats in combat.get('mountSeatTemplates', {}).items():
        # Workbook compare label only, not a game CodeName or catalog alias.
        label = package.rsplit('/', 1)[-1].removeprefix('BP').casefold()
        templates[label].append(seats)
    for owner, packages in (templates | owners).items():
        if len(packages) == 1:
            for seat in packages[0]:
                mount = seat['mountCodeName'].casefold()
                groups[(owner, mount)].append(seat)
    return groups


def seat_key(row, mount_column='Mount'):
    return row['Parent'].casefold(), row[mount_column].casefold()


def seat_occurrences(rows, groups):
    pairs = defaultdict(list)
    for row in rows:
        pairs[seat_key(row)].append(row)
    results = {}
    for pair, occurrences in pairs.items():
        candidates = groups.get(pair, [])
        if len(occurrences) != len(candidates):
            continue
        for column, attribute in COLUMNS['Mount Points (Seats)'].items():
            if attribute in ('parent', 'mountCodeName'):
                continue
            asserted = [row for row in occurrences if row[column]]
            wanted = Counter(row[column].casefold() for row in asserted)
            authored = Counter(str(seat[attribute]).casefold() for seat in candidates if attribute in seat)
            compatible = wanted & authored
            # Compare flag multiplicities, never align to the spreadsheet's ordinal.
            # Keep slot-level witnesses only when this join identifies one seat.
            unresolved = []
            for row in asserted:
                value = row[column].casefold()
                if compatible[value]:
                    compatible[value] -= 1
                    results[id(row), column] = 'equal'
                else:
                    unresolved.append(row)
            other_authored = sum(authored.values()) - (len(asserted) - len(unresolved))
            for i, row in enumerate(unresolved):
                results[id(row), column] = 'different' if i < other_authored else 'missing'
    matched = {pair for pair, rows in pairs.items() if len(rows) == len(groups.get(pair, []))}
    return matched, results


def combat_mount(row, aliases, combat, seats):
    base = lookup(aliases, row[''])
    if base is None:
        return None
    candidates = seats.get(seat_key(row, ''), [])
    components = [combat.get('mountComponents', {}).get(seat.get('mountComponentKey'), {}) for seat in candidates]
    coherent = {key: value for key, value in components[0].items()
                if all(key in other and other[key] == value for other in components[1:])} if components else {}
    return base | {'parent': row['Parent'] if candidates else None, 'component': coherent}


BASIC_COSTS = {'BMat': 'Cloth', 'EMat': 'Explosive', 'RMat': 'Wood', 'HEMat': 'HeavyExplosive', 'Relic': 'RelicMaterials'}
MPF_ITEM_PACK_FIELDS = BASIC_COSTS.keys() | {'CrateProductionTime', 'QuantityPerCrate'}
# Verified native exclusion witnesses in the supplied workbook, not a reconstruction
# of eligibility for unlisted or future item types.
KNOWN_MPF_RELIC_EXCLUSIONS = {'RelicArmouredCar', 'RelicLightTank', 'RelicMediumTank', 'RelicScoutVehicle', 'RelicTruck'}
FACILITY_COSTS = {'CMat': 'FacilityMaterials1', 'PCMat': 'FacilityMaterials2', 'SCMat': 'FacilityMaterials3',
                  **{f'AssMat{i}': f'FacilityMaterials{i+3}' for i in range(1, 6)}, 'Rare Alloys': 'FacilityMaterials9'}
STRUCTURE_COSTS = {'BMat': 'Cloth', 'RMat': 'Wood', 'Concrete': 'Concrete', 'Gravel': 'GroundMaterials',
                   'Pipes': 'PipeMaterials', 'Sandbags': 'SandbagMaterials', 'Barbed Wire': 'BarbedWireMaterials',
                   'Metal Beams': 'MetalBeamMaterials'}
WORLD_UNSUPPORTED = {
    'Maps': {'bCanOceanTravel': 'not serialized in current map table; absent in workbook rows'},
    'Mount Points': {'Activity State Infos': 'raw montage/array is not the normalized activity object',
                     'Ammo Stackable': 'not derived from the exported mount component fields'},
    'Vehicle Profiles': {'bCanUseStructures': 'not serialized in current vehicle profile table'},
    'Structure Profiles': {'bSupportsAdvancedConstruction': 'not serialized in current structure profile table'},
}


def computed_paths(tab):
    fields = {}
    if tab in CATALOG:
        fields['Faction Variant'] = 'comparison.faction'
    if tab in ('Logistics Items', 'Items (Factory)', 'Items (MPF)'):
        fields |= {k: 'comparison.cost.' + v for k, v in BASIC_COSTS.items()}
    if tab == 'Items (MPF)':
        fields |= {'Type': 'comparison.queueOrBuildType', 'CrateProductionTime': 'comparison.nominalMpfItemWorkTime'}
    if tab == 'Vehicles':
        fields |= {k: 'comparison.buildCost.' + v for k, v in BASIC_COSTS.items()}
        fields.update({f'Disable Chance: {name}': f'subsystemDisableChances.{key}'
                       for name, key in [('Track', 'Track'), ('Engine', 'FuelTank'), ('Turret1', 'Turret'),
                                         ('Turret2', 'Turret2'), ('Turret3', 'Turret3'), ('Turret4', 'Turret4'), ('Turret5', 'Turret5')]})
    if tab.startswith('Structures ('):
        fields |= {f'Fac: {k}': 'comparison.alternateBuildCost.' + v for k, v in (STRUCTURE_COSTS | FACILITY_COSTS).items()}
        fields |= {f'Cost: {k}': 'comparison.buildCost.' + v for k, v in (STRUCTURE_COSTS | FACILITY_COSTS).items()}
    if tab == 'Facilities (Mods)':
        fields |= {k: 'buildCostsByTier.T1.' + v for k, v in (STRUCTURE_COSTS | FACILITY_COSTS).items()}
        fields['RareAlloys'] = 'buildCostsByTier.T1.FacilityMaterials9'
    return fields


AIR_PARTS = {'Type': 'partType', 'Slot Codename': 'slotCodeName', 'Base Codename': 'basePartCodeName',
             'Wrecked Part Codename': 'wreckedPartCodeName'}


def join_mount(row, catalog):
    owner = lookup(catalog, row['Parent'])
    if not owner:
        return None
    matches = [{k: v for k, v in mount.items() if k not in ('station', 'seatIndex')}
               for mount in owner.get('armaments', [])
               if mount.get('mountCodeName', '').casefold() == row[''].casefold()]
    if not matches or any(item != matches[0] for item in matches):
        return None
    selected = matches[0] | {'parent': owner['codeName']}
    for key in ('minRange', 'maxRange'):
        if key + 'Meters' in selected:
            selected[key + 'Cm'] = selected[key + 'Meters'] * 100
    # Sheet is the mount's own reload duration, not a separately resolved reloader seat.
    if selected.get('requiresExternalReload') or selected.get('onlyExternalReload'):
        selected['reloadSeconds'] = selected.get('mountReloadSeconds')
    return selected


def air_part_cells(sheet_row, catalog_record):
    slots = index(catalog_record.get('aircraftComponents', {}).get('slots', []), 'slotCodeName')
    result = {}
    for i in range(1, 12):
        possibilities = slots.get((sheet_row.get(f'Part {i} Slot Codename') or '').casefold(), [])
        for label, key in AIR_PARTS.items():
            values = {part.get(key) for part in possibilities}
            if len(values) == 1:
                result[f'{i}.{key}'] = values.pop()
    return result


def material_cost(record, name):
    values = record.get(name, [])
    return {entry['codeName']: entry['quantity'] for entry in values}


def index(records, key):
    indexed = defaultdict(list)
    for row in records:
        label = row.get(key)
        if isinstance(label, str):
            indexed[label.casefold()].append(row)
    return indexed


def lookup(indexed, key):
    values = indexed.get(key.casefold(), [])
    return values[0] if len(values) == 1 else None


def pick(value, path):
    for key in path.split('.'):
        value = value.get(key) if isinstance(value, dict) else None
    return value


def compare(cell, value, *, object_path=False, package_path=False):
    if value is None:
        return 'missing'
    if isinstance(value, bool):
        return 'equal' if cell.casefold() == str(value).casefold() else 'different'
    if isinstance(value, (int, float)):
        try:
            return 'equal' if math.isclose(float(cell), value, abs_tol=1e-8, rel_tol=1e-8) else 'different'
        except ValueError:
            return 'different'
    if isinstance(value, dict) and len(cell) < 4000:
        try:
            shown = literal_eval(cell)
        except (ValueError, SyntaxError):
            return 'different'
        if not isinstance(shown, dict) or any(not isinstance(key, str) for key in shown):
            return 'different'
        shown = {key.casefold(): scalar for key, scalar in shown.items()}
        return 'equal' if value.keys() == shown.keys() and all(compare(str(shown[k]), v) == 'equal' for k, v in value.items()) else 'different'
    if isinstance(value, list) and len(cell) < 4000:
        try:
            shown = literal_eval(cell)
        except (ValueError, SyntaxError):
            shown = [entry.strip() for entry in cell.split(',')]
        if isinstance(shown, (list, tuple)) and all(isinstance(item, str) for item in [*shown, *value]):
            shown = [entry.split('::')[-1] for entry in shown]
        return 'equal' if value == shown else 'different'
    if isinstance(value, str):
        if object_path or package_path:
            cell = re.sub(r'^/Game/', 'War/Content/', cell)
        if package_path:
            cell = re.sub(r'\.(?:\d+|png)$', '', cell).casefold()
            value = re.sub(r'\.(?:\d+|png)$', '', value).casefold()
        # The catalog normalizes enum prefixes, but not prose.
        if re.fullmatch(r'E\w+::\w+', cell) and '::' not in value:
            return 'equal' if value in (cell.split('::', 1)[1], cell.replace('::', '')) else 'different'
        if cell in {'None', 'none'} and value == '':
            return 'equal'
        return 'equal' if cell == value else 'different'
    return 'not_scalar'


def facility_recipes(row, facilities):
    facility = facilities.get(row['Process Structure'], {})
    mod = row['Process Mod']
    return facility.get('baseRecipes', []) if mod == 'Default' else facility.get('modifications', {}).get(mod, {}).get('recipes', [])


def recipe_channels(row):
    channels = {'inputs': [], 'outputs': []}
    for name, code in row.items():
        if not code or not (slot := re.fullmatch(r'(Input|Output) (Mat\.|Fuel|Crate) \d Name', name)):
            continue
        prefix = name[:-4]
        channel = channels[slot[1].lower() + 's']
        channel.append((code.casefold(), {'Mat.': 'item', 'Fuel': 'liquid', 'Crate': 'crate'}[slot[2]], prefix))
    return channels


def join_process(row, facilities):
    channels = recipe_channels(row)
    # Match an exact channel plus code footprint where channel data is exported;
    # older catalogs can only join name footprints, not validate I/O channels.
    def build_index(recipe, channel):
        edges = recipe.get(channel, [])
        scoped = all('channel' in edge for edge in edges)
        return ({(entry['codeName'].casefold(), entry['channel'] if scoped else None): entry for entry in edges}, scoped)

    matches = []
    for recipe in facility_recipes(row, facilities):
        if 'assembly' in recipe or 'consumeResourceNodes' not in recipe and 'duration' not in recipe:
            continue
        slots = {}
        for channel, items in channels.items():
            keyed, scoped = build_index(recipe, channel)
            ids = [(code, category if scoped else None) for code, category, _ in items]
            if len(set(ids)) != len(ids) or set(ids) != set(keyed) or len(keyed) != len(recipe.get(channel, [])):
                break
            for key, (_, _, prefix) in zip(ids, items):
                entry = keyed[key]
                slots[prefix + 'Name'] = entry['codeName']
                slots[prefix + 'Quantity'] = entry['quantity']
                slots[prefix + 'Limit'] = entry.get('limit')
        else:
            matches.append(recipe | {'comparison': slots})
    return matches[0] if len(matches) == 1 else None


def join_assembly(row, facilities):
    output = row['Output'].casefold()
    required = (row['Required Input'] or 'None').casefold()
    options = []
    for recipe in facility_recipes(row, facilities):
        if recipe.get('assembly'):
            pairs = [(recipe['assembly']['outputCodeName'], recipe['assembly'].get('requiredCodeName') or 'None')]
        else:
            pairs = [(entry['codeName'], recipe.get('requires') or 'None') for entry in recipe['outputs']]
        options.extend(recipe | {'output': a, 'requires': b} for a, b in pairs
                       if a.casefold() == output and b.casefold() == required)
    return options[0] if len(options) == 1 else None


def join_mod(row, facilities, standalone):
    if mod := re.fullmatch(r'(.+)\[EFortModificationType::([^]]+)\]', row['']):
        parent, key = mod.groups()
        recipe_mod = facilities.get(parent, {}).get('modifications', {}).get(key)
        slot_mod = standalone.get(parent, {}).get(key)
        if (recipe_mod is None) != (slot_mod is None):
            record = recipe_mod if recipe_mod is not None else slot_mod
            return record | {'parent': parent}
    return None


def audit(cache, catalog_dir, icon_audit=None, icon_build_manifest=None):
    def load(name):
        file = catalog_dir / f'{name}.json'
        return json.loads(file.read_text()) if file.is_file() else {}

    metadata, recipes, world, definitions, components, resources, combat, logistics = (load(name) for name in (
        'metadata', 'recipes', 'world', 'definitions', 'vehicle-component-profiles', 'resource-fields', 'combat-definitions', 'logistics-definitions'))
    for derived in (world, definitions, components, resources, combat, logistics):
        if derived.get('gameBuild') and derived['gameBuild'] != recipes.get('_gameBuild'):
            raise ValueError('catalog files do not describe the same build')
    icon_sources = {}
    if icon_audit:
        icon_report = json.loads(icon_audit.read_text())
        witness = icon_report.get('gameBuild')
        if witness is None:
            source_manifest = icon_build_manifest or icon_audit.parent / 'exports/game-build.json'
            witness = json.loads(source_manifest.read_text())
        if witness != recipes.get('_gameBuild'):
            raise ValueError('icon audit does not describe the same public build')
        icon_sources = {key: value['package'] for key, value in icon_report.get('resolved', {}).items()
                        if key in metadata and value.get('package') and value.get('state') == 'ok' and
                        value.get('output') == 'ok' and not value.get('donor') and not value.get('provenance')}
    catalog = index([row | {'codeName': key} for key, row in metadata.items()], 'codeName')
    facilities = recipes.get('facilities', {})
    mpf_rows = definitions.get('mpfPacks', {})
    if KNOWN_MPF_RELIC_EXCLUSIONS & mpf_rows.keys():
        raise ValueError('verified relic exclusions must not be MPF vehicle packs')
    mpf_packs = index([row | {'codeName': key} for key, row in mpf_rows.items()], 'codeName')
    combat_indices = {tab: index([row | {'codeName': key} for key, row in combat[table].items()], 'codeName')
                      for tab, table in COMBAT_TABS.items() if table in combat}
    seat_groups = seat_index(combat)
    logistics_indices = {name: index([row | {'codeName': key} for key, row in logistics.get(name, {}).items()], 'codeName')
                         for name in ('structures', 'items')}
    maps = index(world.get('maps', []), 'codeName')
    surfaces = index([row for group in world.get('surfaceMovementModifiers', {}).values() for row in group], 'material')
    refinery = index([row | {'key': f"{row['sourceCodeName']}_{row['outputCodeName']}",
                             'sourceName': pick(lookup(catalog, row['sourceCodeName']), 'displayName'),
                             'outputName': pick(lookup(catalog, row['outputCodeName']), 'displayName')}
                      for row in metadata.get('Refinery', {}).get('refineryQueues', [])], 'key')
    room_owners = defaultdict(list)
    for parent, vehicle in metadata.items():
        for room in vehicle.get('shipRooms', []):
            room_owners[room['codeName']].append({'parent': parent, **room.get('geometry', {})})
    rooms = {key: value | (room_owners[key][0] if room_owners[key] and all(x == room_owners[key][0] for x in room_owners[key]) else {})
             for key, value in components.get('shipRooms', {}).items()}
    part_slots = components.get('aircraftParts', {})
    surfaces_air = components.get('airSurfaces', {})
    parts = {key: part_slots.get(key, {}) | surfaces_air.get(key, {}) for key in part_slots.keys() | surfaces_air.keys()}
    nodes = resources.get('nodes', {})
    node_records = index([record | {
        'nodeCode': key.removeprefix('BP').removesuffix('_C'),
        'nextTierPaths': [pick(nodes.get(item), 'objectPath') for item in record.get('nextTierNodeIds', [])]
    } for key, record in nodes.items()], 'nodeCode')
    resource_fields = {key: record | {
        'primaryResourceObjectPath': pick(nodes.get(record.get('primaryNodeId')), 'objectPath'),
        'secondary': {str(i): sub for i, sub in enumerate(record.get('secondaryPickups', []), start=1)},
    } for key, record in resources.get('fields', {}).items()}
    profile_indices = {}
    for tab, (profile_type, group, _) in PROFILES.items():
        profile_indices[tab] = defaultdict(list)
        for record in metadata.values():
            if record.get(profile_type) and record.get(group) is not None:
                payload = record[group].copy()
                if 'bypassesRapidDecay' in payload:
                    payload['bypassesRapidDecayForNearbyStructures'] = payload.pop('bypassesRapidDecay')
                profile_indices[tab][record[profile_type].casefold()].append(payload)
    results = []
    for line in (cache / 'tabs').read_text().splitlines():
        gid, tab = line.split('\t', 1)
        with (cache / f'{gid}.csv').open(newline='', encoding='utf-8-sig') as file:
            if tab == 'dump-info':
                results.append({'tab': tab, 'gid': gid, 'label': next(csv.reader(file))[0]})
                continue
            sheet = csv.DictReader(file)
            headers = sheet.fieldnames or []
            report = {'tab': tab, 'gid': gid, 'rows': 0, 'joined': 0, 'unjoinedKeys': [],
                      'logisticsDefinitionOnlyKeys': [], 'columns': []}
            if tab == 'Items (MPF)':
                report['knownMpfExclusions'] = []
            if tab == 'Mount Points (Seats)':
                sheet = list(sheet)
                matched_seats, seat_flags = seat_occurrences(sheet, seat_groups)
            fields = (COMMON if tab in CATALOG else {}) | (STRUCTURE if tab.startswith('Structures (') else {}) | COLUMNS.get(tab, {})
            computed = computed_paths(tab)
            if tab == 'Items (MPF)' and mpf_packs:
                computed['QuantityPerCrate'] = 'comparison.packSize'
            if tab == 'Aircraft':
                computed |= {f'Part {i} {label}': f'partColumns.{i}_{key}' for i in range(1, 12) for label, key in AIR_PARTS.items()}
            if tab == 'Mount Points' and tab not in combat_indices:
                computed |= {f'{label} Distance (Range)': f'{key}RangeCm' for label, key in (('Min','min'),('Max','max'))}
            flat_slots = {h for h in headers if re.fullmatch(r'(?:Input|Output) (?:Mat\.|Fuel|Crate) \d (?:Name|Quantity|Limit)', h)}
            fields |= computed
            redundant = REDUNDANT_IDENTITIES.get(tab, set()) | {name for name in flat_slots if name.endswith('Name')}
            verified_identity_columns = {'Parent'} if tab == 'Mount Points' and tab in combat_indices else set()
            if tab.startswith('Structures ('):
                verified_identity_columns |= {'MountCodeName'} | {h for h in headers if re.fullmatch(r'Fuel Tank \d Item(?: Codename)?', h)}
            if tab == 'Aircraft':
                verified_identity_columns |= {h for h in headers if re.fullmatch(r'Part \d+ Slot Codename', h)}
            asset_columns = {'SubTypeIcon.ObjectPath': 'subTypeIconPath'} if tab == 'Logistics Items' else {}
            if icon_audit and tab in CATALOG and 'Icon.ObjectPath' in headers:
                asset_columns['Icon.ObjectPath'] = 'catalogIconPackage'
            fields |= asset_columns
            if tab in combat_indices:
                fields |= combat_paths(tab)
            columns = {h: Counter() for h in headers}
            witnesses = defaultdict(list)
            for row in sheet:
                if None in row:
                    raise ValueError(f'{tab}: extra CSV columns on row {row.get("", report["rows"] + 1)}')
                key = row.get('') or ''
                if not key:
                    continue
                report['rows'] += 1
                record = None
                raw_scope = None
                as_item = False
                pack = None
                has_exact_art = False
                if tab in CATALOG:
                    record = lookup(catalog, key)
                    has_exact_art = key in metadata and (not tab.startswith('Structures (') or metadata[key].get('itemType') == 'structure')
                    if has_exact_art and key in icon_sources:
                        record = record | {'catalogIconPackage': icon_sources[key]}
                    raw_facet = 'structures' if tab.startswith('Structures (') else 'items' if tab in (
                        'Logistics Items', 'Items (Factory)', 'Items (MPF)') else None
                    raw = lookup(logistics_indices[raw_facet], key) if raw_facet else None
                    if record is None and raw is not None:
                        # Compare only the dynamic row, not a synthesized inventory pickup or actor.
                        report['logisticsDefinitionOnlyKeys'].append(key)
                        raw_scope = raw_facet
                        record = {'structureData': raw, 'ramDamageReceivedFlags': raw.get('ramDamageReceivedFlags'),
                                  'buildCost': raw.get('buildCost', []),
                                  'structureBuild': {'alternateBuildCost': raw.get('alternateBuildCost', [])}} if raw_facet == 'structures' else raw
                    if record is None and tab == 'Uniforms' and key == '(Unused Chemical Uniform)':
                        # Witnessed enum-indexed ChemicalW template; not an item code or catalog alias.
                        template = logistics.get('uniformTemplates', {}).get('ChemicalW')
                        if template is not None:
                            report['logisticsDefinitionOnlyKeys'].append(key)
                            raw_scope = 'uniformTemplates'
                            record = {'uniformData': template}
                    game_row = lookup(combat_indices.get(tab, {}), key)
                    if record is not None or game_row is not None:
                        record = (record or {}) | {'combat': game_row}
                        if tab == 'Ammo':
                            damage = pick(game_row, 'damageTypeCodeName')
                            record['damageDefinition'] = combat.get('damageTypes', {}).get(damage)
                        if tab.startswith('Structures (') and not raw_scope:
                            record |= structure_join_fields(row, record)
                        if tab == 'Uniforms':
                            record['mitigation'] = {str(i): entry for i, entry in enumerate(
                                record.get('uniformData', {}).get('damageMitigation', []), start=1)}
                        if tab == 'Ships':
                            record['ballasts'] = {item['type'].split('::')[-1]: item for item in record.get('shipDefinition', {}).get('ballasts', [])}
                        if tab == 'Aircraft':
                            record = record | {'partColumns': {k.replace('.', '_', 1): v for k, v in air_part_cells(row, record).items()}}
                        faction = {True: 'EFactionId::Wardens', False: 'EFactionId::Colonials'}.get(record.get('warden'))
                        build = material_cost(record, 'buildCost')
                        as_item = record.get('itemType') == 'item' or (raw_facet == 'items' and raw is not None and record.get('itemType') is None)
                        nominal_mpf = None
                        if tab == 'Items (MPF)' and mpf_packs and not as_item:
                            pack = lookup(mpf_packs, key)
                            if key in KNOWN_MPF_RELIC_EXCLUSIONS:
                                report['knownMpfExclusions'].append(key)
                        if tab == 'Items (MPF)' and as_item:
                            time = record.get('crateProductionTime')
                            factor = pick(definitions, 'factoryOperations.MassProduction.productionTimeMultiplier')
                            if isinstance(time, (int, float)) and isinstance(factor, (int, float)):
                                nominal_mpf = time * factor
                        record = record | {'comparison': {'faction': faction, 'buildCost': build,
                            'alternateBuildCost': material_cost(record.get('structureBuild', {}), 'alternateBuildCost'),
                            'cost': material_cost(record, 'crateCost') if as_item else material_cost(pack or {}, 'baseInputs'),
                            'packSize': record.get('quantityPerCrate') if as_item else pick(pack, 'basePackSize'),
                            'queueOrBuildType': pick(record, 'productionCategories.massProductionQueueType') if as_item else
                                                (pick(pack, 'buildType') or record.get('vehicleBuildType') or record.get('buildLocationType')),
                            'nominalMpfItemWorkTime': nominal_mpf}}
                elif tab in PROFILES:
                    definition_table = PROFILES[tab][2]
                    if definition_table in definitions:
                        record = definitions[definition_table].get(key)
                    else:
                        possible = profile_indices[tab].get(key.split('::')[-1].casefold(), [])
                        if possible and all(record == possible[0] for record in possible):
                            record = possible[0]
                elif tab == 'Mount Points':
                    record = combat_mount(row, combat_indices[tab], combat, seat_groups) if tab in combat_indices else join_mount(row, catalog)
                elif tab == 'Mount Points (Seats)':
                    pair = seat_key(row)
                    if pair in matched_seats:
                        candidates = seat_groups[pair]
                        record = (candidates[0] if len(candidates) == 1 else {}) | {
                            'parent': row['Parent'], 'mountCodeName': row['Mount']}
                elif tab == 'Damage Types':
                    record = lookup(combat_indices.get(tab, {}), key)
                elif tab == 'Ship Rooms':
                    record = rooms.get(key)
                elif tab == 'Aircraft Parts':
                    record = parts.get(key)
                elif tab == 'Resources (Nodes)':
                    record = lookup(node_records, key)
                elif tab == 'Resources (Fields)':
                    record = resource_fields.get(key)
                elif tab == 'Damage Profiles':
                    record = definitions.get('damageProfiles', {}).get(key)
                elif tab == 'Maps':
                    record = lookup(maps, key)
                elif tab == 'Global Movement Modifiers':
                    record = lookup(surfaces, key.removeprefix("PhysicalMaterial'").removesuffix("'"))
                elif tab == 'Items (Refinery)':
                    record = lookup(refinery, key)
                elif tab == 'Facilities (Mods)':
                    record = join_mod(row, facilities, definitions.get('facilityStandaloneMods', {}))
                elif tab == 'Facilities (Processes)':
                    record = join_process(row, facilities)
                elif tab == 'Facilities (Assembly)':
                    record = join_assembly(row, facilities)
                if record is not None:
                    report['joined'] += 1
                else:
                    report['unjoinedKeys'].append(key)
                for name, cell in row.items():
                    statuses = columns[name]
                    if cell is None or cell == '':
                        statuses['blank'] += 1
                        continue
                    statuses['nonempty'] += 1
                    if record is None:
                        statuses['unjoinedNonempty'] += 1
                        continue
                    if not name:
                        statuses['identityNonempty'] += 1
                        continue
                    if name in redundant:
                        statuses['redundantIdentityNonempty'] += 1
                        continue
                    if name in WORLD_UNSUPPORTED.get(tab, {}):
                        statuses['unsupportedNonempty'] += 1
                        continue
                    flag_result = seat_flags.get((id(row), name)) if tab == 'Mount Points (Seats)' else None
                    if name in fields:
                        if (name in asset_columns and (not has_exact_art or (name == 'Icon.ObjectPath' and key not in icon_sources))) or (
                            raw_scope and not raw_path_applicable(raw_scope, fields[name])
                        ) or (
                            tab == 'Items (MPF)' and not as_item and name in MPF_ITEM_PACK_FIELDS and (not pack or name == 'CrateProductionTime')
                        ):
                            statuses['scopeExcludedNonempty'] += 1
                            continue
                        actual = pick(record, fields[name])
                        if tab in ('Facilities (Assembly)', 'Items (Refinery)', 'Mount Points') and name in (
                            'Output', 'Required Input', 'Refined Item ID', 'Source Item ID', 'Parent',
                        ) and isinstance(actual, str):
                            cell, actual = cell.casefold(), actual.casefold()
                    elif name in flat_slots:
                        actual = record['comparison'].get(name)
                        if name.endswith('Name') and isinstance(actual, str):
                            cell, actual = cell.casefold(), actual.casefold()
                    else:
                        statuses['unreviewedNonempty'] += 1
                        continue
                    result = flag_result or compare(cell, actual,
                                     object_path=(name.endswith('.ObjectPath') or name == 'Map Image Path'),
                                     package_path=(name in asset_columns or tab == 'Aircraft' and name in {
                                         'Collision Speed Damage Curve', 'Wheel Grip Curve', 'Wheel Rolling Resistance Curve',
                                         'Wheel Rolling Resistance Unsupported Surface Curve', 'Trim Curve Table', 'AirDensityCurve'}))
                    if result == 'equal' and name in verified_identity_columns:
                        result = 'redundantIdentityNonempty'
                    statuses[result] += 1
                    if result == 'different' and len(witnesses[name]) < 4 and (not flag_result or actual is not None):
                        witnesses[name].append({'key': key, 'sheet': cell[:240], 'catalog': actual[:240] if isinstance(actual, str) else actual})
            for name, counts in columns.items():
                unavailable = WORLD_UNSUPPORTED.get(tab, {}).get(name)
                notes = unavailable
                if tab == 'Items (MPF)' and name in MPF_ITEM_PACK_FIELDS:
                    notes = ('Item nominal work only; vehicle/structure work time is not a comparable sheet claim.'
                             if name == 'CrateProductionTime' else
                             'Item values or eligible native base pack quantities; no discount or relic pack inferred.')
                state = ('identity' if not name else 'redundantIdentity' if name in redundant or name in verified_identity_columns else 'unsupported' if unavailable else
                         'computed' if name in computed or name in flat_slots else 'mapped' if name in fields else 'unreviewed')
                report['columns'].append({'column': name or '(row key)', 'status': state,
                                          'path': fields.get(name), **({'note': notes} if notes else {}), **counts,
                                          **({'witnesses': witnesses[name]} if witnesses[name] else {})})
            results.append(report)
    totals = Counter()
    states = Counter()
    for sheet in results:
        for column in sheet.get('columns', []):
            states[column['status']] += 1
            totals.update({key: value for key, value in column.items() if isinstance(value, int)})
    row_totals = {name: sum(sheet.get(name, 0) for sheet in results) for name in ('rows', 'joined')}
    row_totals['logisticsDefinitionOnly'] = sum(len(sheet.get('logisticsDefinitionOnlyKeys', [])) for sheet in results)
    return {'gameBuild': recipes.get('_gameBuild'), 'columnStatuses': dict(states),
            'rowTotals': row_totals, 'cellTotals': dict(totals), 'sheets': results}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('cache', type=Path, help='Directory containing tabs (gid TAB label) and <gid>.csv files')
    parser.add_argument('--catalog-dir', type=Path, default=Path('parser/data'))
    parser.add_argument('--icon-audit', type=Path, help='Pinned generator icon report')
    parser.add_argument('--icon-build-manifest', type=Path, help='Manifest of the exports used to generate the icon report')
    args = parser.parse_args()
    print(json.dumps(audit(args.cache, args.catalog_dir, args.icon_audit, args.icon_build_manifest), ensure_ascii=False, indent=2))


if __name__ == '__main__':
    main()
