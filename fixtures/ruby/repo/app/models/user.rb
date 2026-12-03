require_relative "./base_model"

class User < BaseModel
  def self.create(name)
    new(name)
  end

  def initialize(name)
    @name = name
  end

  def save
    self.validate
    super
  end

  def validate; end
end
