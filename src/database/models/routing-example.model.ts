import {
  Model,
  DataTypes,
  InferAttributes,
  InferCreationAttributes,
  CreationOptional,
} from 'sequelize'
import { sequelize } from '../connection'

export type RoutingExampleTargetType = 'tool' | 'knowledge'
export type RoutingExampleType =
  | 'positive'
  | 'negative'
  | 'continuation'
  | 'clarification'
  | 'slot_value'

export class RoutingExampleModel extends Model<
  InferAttributes<RoutingExampleModel>,
  InferCreationAttributes<RoutingExampleModel>
> {
  declare id: CreationOptional<string>
  declare agentId: string | null
  declare intentId: string | null
  declare targetType: RoutingExampleTargetType
  declare targetId: string | null
  declare targetKey: string | null
  declare exampleType: CreationOptional<RoutingExampleType>
  declare text: string
  declare language: CreationOptional<string>
  declare weight: CreationOptional<number>
  declare enabled: CreationOptional<boolean>
  declare metadata: CreationOptional<Record<string, any> | null>
  declare createdAt: CreationOptional<Date>
  declare updatedAt: CreationOptional<Date>
}

RoutingExampleModel.init(
  {
    id: {
      type: DataTypes.UUID,
      defaultValue: DataTypes.UUIDV4,
      primaryKey: true,
    },
    agentId: {
      type: DataTypes.UUID,
      allowNull: true,
      references: {
        model: 'agents',
        key: 'id',
      },
    },
    intentId: {
      type: DataTypes.UUID,
      allowNull: true,
      references: {
        model: 'intents',
        key: 'id',
      },
    },
    targetType: {
      type: DataTypes.ENUM('tool', 'knowledge'),
      allowNull: false,
    },
    targetId: {
      type: DataTypes.UUID,
      allowNull: true,
    },
    targetKey: {
      type: DataTypes.STRING(150),
      allowNull: true,
    },
    exampleType: {
      type: DataTypes.ENUM('positive', 'negative', 'continuation', 'clarification', 'slot_value'),
      allowNull: false,
      defaultValue: 'positive',
    },
    text: {
      type: DataTypes.TEXT,
      allowNull: false,
    },
    language: {
      type: DataTypes.STRING(10),
      allowNull: false,
      defaultValue: 'id',
    },
    weight: {
      type: DataTypes.FLOAT,
      allowNull: false,
      defaultValue: 1.0,
    },
    enabled: {
      type: DataTypes.BOOLEAN,
      allowNull: false,
      defaultValue: true,
    },
    metadata: {
      type: DataTypes.JSONB,
      allowNull: true,
    },
    createdAt: {
      type: DataTypes.DATE,
      allowNull: false,
      defaultValue: DataTypes.NOW,
    },
    updatedAt: {
      type: DataTypes.DATE,
      allowNull: false,
      defaultValue: DataTypes.NOW,
    },
  },
  {
    sequelize,
    tableName: 'routing_examples',
    timestamps: true,
    underscored: false,
  }
)

export default RoutingExampleModel
